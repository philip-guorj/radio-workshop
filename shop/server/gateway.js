/**
 * 电台工坊 · 官网商店 — 可插拔支付网关抽象层
 *
 * 一个订单可含多个包（购物车批量结算）：订单金额求和，一次付款，
 * 解锁后按包分别签发一次性下载链接 / 字幕激活码（status() 返回 downloads[] / licenseCodes[]）。
 * 老单（单 pack / dlToken / licenseCode 字段）继续兼容。
 *
 * 网关：
 *   - manual：下单即「已支付」，签发下载链接（演示/兜底通道）。
 *   - wechat：个人收款码 → pending，收款码 + 订单号；卖家核账或凭证 OCR 后 confirm() 解锁。
 *   - stripe / alipay：占位，需商户凭据 + webhook 验签后才能签发。
 *
 * 合规边界（见 docs/BUSINESS-LEGAL.md）：支付在官网（App 外）；App 内零付费入口，
 * 只接受用户手动导入的文件，不知道「包」和订单的存在。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const license = require('./license');

const SHOP = path.join(__dirname, '..');
const ORDERS = path.join(SHOP, 'orders', 'orders.json');

function loadOrders() {
  try { return JSON.parse(fs.readFileSync(ORDERS, 'utf-8')); } catch (e) { return []; }
}
function saveOrders(list) {
  fs.mkdirSync(path.dirname(ORDERS), { recursive: true });
  fs.writeFileSync(ORDERS, JSON.stringify(list, null, 2));
}
function token() { return require('crypto').randomBytes(8).toString('hex'); }
function orderIdNow() { return 'RW' + Date.now().toString(36).toUpperCase() + '-' + token().slice(0, 4).toUpperCase(); }

/** 收款码图片相对路径（卖家把真实微信收款码放到 shop/web/wechat-pay-qr.png） */
const WECHAT_QR_URL = '/wechat-pay-qr.png';

function isLicensePack(pack) { return !!(pack && (pack.kind === 'license' || pack.kind === 'subtitle' && pack.license_type)); }

/** 把 catalog 包压成订单里的商品快照（不依赖下单后 catalog 变化） */
function itemOf(p) {
  return {
    id: p.id,
    title: p.title,
    kind: p.kind || 'stations',
    price_cny: Number(p.price_cny || 0),
    license_type: p.license_type || null,
    license_hours: p.license_hours || (p.license_days || 30) * 24,
  };
}

/** 给已支付订单逐包签发链接/激活码（只调用一次；重复 confirm 走 paid 幂等分支） */
function fulfill(rec) {
  rec.downloads = [];
  rec.licenses = [];
  (rec.items || []).forEach(function (item) {
    var pack = { id: item.id, kind: item.kind, license_type: item.license_type, license_hours: item.license_hours };
    if (isLicensePack(pack)) {
      var code = license.issue(pack, rec.orderId);
      rec.licenses.push({ packId: item.id, title: item.title, code: code });
    } else {
      var t = token();
      rec.downloads.push({ packId: item.id, title: item.title, url: '/download/' + t, kind: item.kind || 'stations' });
    }
  });
  // 兼容老前端 / 老查单逻辑：单商品订单保留 legacy 字段
  if (rec.downloads.length === 1) rec.dlToken = rec.downloads[0].url.split('/').pop();
  if (rec.licenses.length === 1) rec.licenseCode = rec.licenses[0].code;
  // 多包订单额外签发一个「合并包」链接：一次下载、一次导入即可（逐包链接仍保留）
  rec.bundleToken = rec.downloads.length >= 2 ? token() : null;
}

/** 统一订单响应：新字段 downloads[]/licenseCodes[] + legacy 单数字段 */
function responseFor(rec, already) {
  var downloads = rec.downloads || [];
  var licenseCodes = rec.licenses || [];
  if (!rec.items && rec.status === 'paid') {
    // 历史订单：只有 pack / dlToken / licenseCode
    if (rec.dlToken) downloads = [{ packId: rec.pack, title: rec.title, url: '/download/' + rec.dlToken, kind: rec.kind || 'stations' }];
    if (rec.licenseCode) licenseCodes = [{ packId: rec.pack, title: rec.title, code: rec.licenseCode }];
  }
  return {
    found: true, already: !!already, orderId: rec.orderId, status: rec.status,
    gateway: rec.gateway, amount_cny: rec.amount_cny,
    notifyOptIn: rec.notifyOptIn === true,
    kind: rec.kind || (downloads.length + licenseCodes.length > 1 ? 'bundle' : 'stations'),
    downloads: downloads, licenseCodes: licenseCodes,
    downloadUrl: downloads.length ? downloads[0].url : null,
    licenseCode: licenseCodes.length ? licenseCodes[0].code : null,
    bundleUrl: rec.bundleToken ? '/download-all/' + rec.bundleToken : null,
  };
}

/**
 * 批量下单：一个订单含 N 个包，金额 = 各包价格之和。
 * manual / 0 元直接签发；wechat 付费返回 pending + 收款码，等核账。
 */
function orderBatch(packs, payerInfo, gatewayName, opts) {
  if (!Array.isArray(packs) || !packs.length) return { orderId: null, status: 'error', note: '购物车为空' };
  opts = opts || {};
  var gw = gatewayName || 'manual';
  if (gw !== 'manual' && gw !== 'wechat') {
    return {
      orderId: null, status: 'not_configured',
      note: (gateways[gw] && gateways[gw].note) || '支付通道未配置',
    };
  }
  var items = packs.map(itemOf);
  var amount = items.reduce(function (a, i) { return a + i.price_cny; }, 0);
  var list = loadOrders();
  var orderId = orderIdNow();
  var rec = {
    orderId: orderId,
    pack: items.length === 1 ? items[0].id : undefined, // legacy 字段，多包单不写
    packs: items.map(function (i) { return i.id; }),
    items: items,
    title: items.length === 1 ? items[0].title : items.length + ' 个电台包',
    gateway: gw,
    amount_cny: amount,
    status: 'pending',
    kind: items.length === 1 ? items[0].kind : 'bundle',
    payer: payerInfo || {},
    // 更新通知授权：结账页显式勾选才为 true。未授权时不建立订阅关系，
    // App 绑定会被 /api/app/bind 拒绝（买家可在 App 内二次明确同意后开通）。
    notifyOptIn: opts.notifyOptIn === true,
    notifyOptInAt: opts.notifyOptIn === true ? new Date().toISOString() : null,
    notifyOptInSource: opts.notifyOptIn === true ? 'checkout' : null,
    created_at: new Date().toISOString(),
  };
  if (gw === 'manual' || amount === 0) {
    rec.status = 'paid';
    rec.confirmed_at = new Date().toISOString();
    fulfill(rec);
  }
  list.push(rec);
  saveOrders(list);
  var res = responseFor(rec, false);
  res.qrUrl = (gw === 'wechat' && amount > 0) ? WECHAT_QR_URL : null;
  if (gw === 'wechat' && amount > 0) {
    var hasLic = items.some(function (i) { return isLicensePack(i); });
    res.note = hasLic
      ? '请用微信扫收款码付款 ¥' + amount + '，到账确认后自动解锁下载链接与激活码。'
      : '请用微信扫收款码付款 ¥' + amount + '，到账确认后自动解锁下载链接。';
  } else if (gw === 'manual') {
    res.note = amount === 0 ? '免费包，已直接签发。' : '手动发货通道：已直接签发。';
  } else {
    res.note = '免费包，已直接签发下载链接。';
  }
  return res;
}

/** 单包下单（保留旧接口） */
function order(pack, payerInfo, gatewayName, opts) { return orderBatch([pack], payerInfo, gatewayName, opts); }

/** 查单：买家轮询 / 凭订单号取回下载 */
function status(orderId, gatewayName) {
  var rec = loadOrders().find(function (o) { return o.orderId === orderId; });
  if (!rec) return { found: false, status: 'not_found' };
  return responseFor(rec, false);
}

/** 卖家/凭证核账：确认收款后签发所有包的链接和码 */
function confirm(orderId, gatewayName) {
  var list = loadOrders();
  var rec = list.find(function (o) { return o.orderId === orderId; });
  if (!rec) return { found: false };
  if (rec.status === 'paid') return responseFor(rec, true);
  rec.status = 'paid';
  rec.confirmed_at = new Date().toISOString();
  fulfill(rec);
  saveOrders(list);
  return responseFor(rec, false);
}

const gateways = {
  manual: { note: '手动发货：下单即签发下载链接', createOrder: function (packs, payer, opts) { return orderBatch(packs, payer, 'manual', opts); } },
  wechat: { note: '微信收款码：核账后签发', createOrder: function (packs, payer, opts) { return orderBatch(packs, payer, 'wechat', opts); } },
  stripe: { note: 'Stripe 未配置：需 STRIPE_SECRET_KEY + webhook 验签后才可签发下载链接。' },
  alipay: { note: '支付宝未配置：需应用公钥/私钥 + 回调验签后才可签发下载链接。' },
};

module.exports = {
  order, orderBatch, status, confirm, gateways,
  GATEWAYS: Object.keys(gateways), WECHAT_QR_URL,
};
