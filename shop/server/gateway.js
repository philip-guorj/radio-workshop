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
  let h = '';
  const bytes = require('crypto').randomBytes(8);
  return bytes.toString('hex');
}

/**
 * 通用下单：返回 { orderId, status, downloadUrl?, note? }
 *  - 文件由 build-packs.py 预先生成在 shop/packages/，此处只签发一次性下载链接。
 *  - downloadUrl 形如 /download/<token>，服务端按 token 找到对应包文件。
 */
function order(pack, payerInfo, gateway) {
  const gatewayImpl = gateways[gateway] || gateways.manual;
  return gatewayImpl.createOrder(pack, payerInfo, { token, loadOrders, saveOrders });
}

const gateways = {
  /** 手动发货：零依赖，下单即签发下载链接（演示/兜底通道） */
  manual: {
    createOrder(pack, payer, ctx) {
      const list = ctx.loadOrders();
      const orderId = 'RW' + Date.now().toString(36).toUpperCase();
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

  /** 微信支付 / 支付宝（国内）：占位——需商户号 + 证书/密钥，接入后实现扫码 + 回调校验 */
  wechat: {
    createOrder(pack, payer, ctx) {
      return {
        orderId: null, status: 'not_configured',
        note: '微信支付未配置：需微信商户号 + API 证书，实现 JSAPI/扫码下单 + 支付回调校验后签发 downloadUrl。',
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

module.exports = { order, gateways, GATEWAYS: Object.keys(gateways) };
