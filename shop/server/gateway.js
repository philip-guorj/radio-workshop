/**
 * 电台工坊 · 官网商店 — 可插拔支付网关抽象层
 *
 * 设计：一个接口 `createOrder / fulfill`，后端用 `GATEWAY` 环境变量切换。
 *   - manual（默认，零外部依赖）：下单即「已支付」，生成一次性下载链接，订单写本地 orders.json。
 *     用于跑通 可逛→可买→可下载→App 可导入 全链路，不依赖任何第三方支付。
 *   - stripe / wechat / alipay：占位实现，需配置商户凭据后接入。
 *
 * 合规边界（见 docs/BUSINESS-LEGAL.md）：
 *   支付发生在「官网（App 外）」，App 内零付费入口。网关只负责收钱 + 签发文件下载，
 *   与 App 代码完全解耦——App 不需要知道「包」的存在，只接受用户手动导入的文件。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const SHOP = path.join(__dirname, '..');
const ORDERS = path.join(SHOP, 'orders', 'orders.json');

function loadOrders() {
  try { return JSON.parse(fs.readFileSync(ORDERS, 'utf-8')); } catch (e) { return []; }
}
function saveOrders(list) {
  fs.mkdirSync(path.dirname(ORDERS), { recursive: true });
  fs.writeFileSync(ORDERS, JSON.stringify(list, null, 2));
}

/** 生成一个短随机 token（下载链接用） */
function token() {
  const bytes = require('crypto').randomBytes(8);
  return bytes.toString('hex');
}

/** 生成一个可读订单号（短，方便卖家在微信里肉眼对账） */
function orderIdNow() {
  return 'RW' + Date.now().toString(36).toUpperCase() + '-' + token().slice(0, 4).toUpperCase();
}

/** 收款码图片相对路径（前端展示；卖家把真实微信收款码放到 shop/web/wechat-pay-qr.png） */
const WECHAT_QR_URL = '/wechat-pay-qr.png';

/**
 * 通用下单：返回 { orderId, status, downloadUrl?, qrUrl?, amount_cny?, note? }
 *  - 免费包（price 0）：任何网关都直接签发一次性下载链接，无需支付。
 *  - 付费 + manual：下单即「已支付」，生成一次性下载链接（演示/兜底通道）。
 *  - 付费 + wechat（个人收款码）：下单为「pending」，返回收款码给买家扫；
 *      卖家核到账后调 confirm() 才签发 downloadUrl；买家侧轮询 status() 自动解锁。
 */
function order(pack, payerInfo, gateway) {
  const gatewayImpl = gateways[gateway] || gateways.manual;
  const ctx = { token, orderIdNow, loadOrders, saveOrders, WECHAT_QR_URL };
  return gatewayImpl.createOrder(pack, payerInfo, ctx);
}

/** 查询订单状态（买家轮询用）：返回 { found, status, downloadUrl? } */
function status(orderId, gateway) {
  const rec = loadOrders().find(o => o.orderId === orderId);
  if (!rec) return { found: false, status: 'not_found' };
  return {
    found: true,
    status: rec.status,
    downloadUrl: rec.status === 'paid' && rec.dlToken ? '/download/' + rec.dlToken : null,
    gateway: rec.gateway,
    amount_cny: rec.amount_cny,
  };
}

/** 卖家核账：确认「这笔订单收到钱」后签发下载链接（个人收款码无 webhook，靠人工核到账） */
function confirm(orderId, gateway) {
  const list = loadOrders();
  const rec = list.find(o => o.orderId === orderId);
  if (!rec) return { found: false };
  if (rec.status === 'paid') return { found: true, already: true, downloadUrl: rec.dlToken ? '/download/' + rec.dlToken : null };
  rec.status = 'paid';
  rec.dlToken = token();
  rec.confirmed_at = new Date().toISOString();
  saveOrders(list);
  return { found: true, orderId, downloadUrl: '/download/' + rec.dlToken };
}

const gateways = {
  /** 手动发货：零依赖，下单即签发下载链接（演示/兜底通道） */
  manual: {
    createOrder(pack, payer, ctx) {
      const list = ctx.loadOrders();
      const orderId = ctx.orderIdNow();
      const dlToken = ctx.token();
      const rec = {
        orderId, pack: pack.id, title: pack.title, gateway: 'manual',
        amount_cny: pack.price_cny, status: 'paid',
        payer: payer || {}, dlToken,
        created_at: new Date().toISOString(),
      };
      list.push(rec);
      ctx.saveOrders(list);
      return {
        orderId, status: 'paid',
        downloadUrl: '/download/' + dlToken,
        note: '手动发货通道：已生成一次性下载链接。生产接入 Stripe/微信/支付宝前，此为跑通全流程的兜底通道。',
      };
    },
  },

  /** Stripe（国际卡）：占位——需 STRIPE_KEY + 产品/价格 id，接入后实现 Payment Link / Checkout */
  stripe: {
    createOrder(pack, payer, ctx) {
      return {
        orderId: null, status: 'not_configured',
        note: 'Stripe 网关未配置：需设置 STRIPE_SECRET_KEY 与包对应 price_id，并实现 Payment Link/Checkout + webhook 校验后签发 downloadUrl。',
      };
    },
  },

  /**
   * 微信收款码（国内，个人/小微商家收款码）：
   * 免费包直接放行；付费包生成 pending 订单 + 展示卖家收款码，卖家核到账后 confirm() 解锁。
   * 个人收款码无官方查单 API，故用「人工核账」模型；若要全自动核账，改走「微信商户号 + 支付 API」
   * （扫码下单 + 回调/查单），把 confirm 换成 webhook 校验即可，前端流程不变。
   */
  wechat: {
    createOrder(pack, payer, ctx) {
      const list = ctx.loadOrders();
      const orderId = ctx.orderIdNow();
      const price = pack.price_cny || 0;
      // 免费包 / 0 元：直接签发，无需扫码
      if (price === 0) {
        const dlToken = ctx.token();
        const rec = {
          orderId, pack: pack.id, title: pack.title, gateway: 'wechat',
          amount_cny: 0, status: 'paid', payer: payer || {}, dlToken,
          created_at: new Date().toISOString(),
        };
        list.push(rec);
        ctx.saveOrders(list);
        return { orderId, status: 'paid', amount_cny: 0, downloadUrl: '/download/' + dlToken, note: '免费包，已直接签发下载链接。' };
      }
      // 付费：pending，展示收款码，等卖家核到账
      const rec = {
        orderId, pack: pack.id, title: pack.title, gateway: 'wechat',
        amount_cny: price, status: 'pending', payer: payer || {},
        created_at: new Date().toISOString(),
      };
      list.push(rec);
      ctx.saveOrders(list);
      return {
        orderId, status: 'pending', amount_cny: price,
        qrUrl: ctx.WECHAT_QR_URL,
        note: '请用微信扫上方收款码付款 ¥' + price + '。卖家到账确认后本页自动解锁下载链接；也可稍后凭订单号回来取。',
      };
    },
  },
  alipay: {
    createOrder(pack, payer, ctx) {
      return {
        orderId: null, status: 'not_configured',
        note: '支付宝未配置：需支付宝应用公钥/私钥 + 签名，实现当面付/手机网站支付 + 回调验签后签发 downloadUrl。',
      };
    },
  },
};

module.exports = {
  order, status, confirm, gateways,
  GATEWAYS: Object.keys(gateways),
  WECHAT_QR_URL,
};
