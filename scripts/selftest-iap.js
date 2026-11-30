#!/usr/bin/env node
/**
 * 电台工坊 · 字幕高级功能权益闸门自测（Node，无 Xcode）
 *
 * [0] 首次提审形态（rw-config.subtitlePremium = false）
 *     - 恒定不解锁、不查 StoreKit、无任何购买/恢复/激活码入口
 * [1]-[5] 打开开关后的 IAP 链路（mock Capacitor iOS 环境）
 *     - 原生桥可用性与产品 ID 透传
 *     - 月卡 / 体验 / 过期的同步判定
 *     - 交易推送 → RWLicense 快照更新
 *     - 恢复购买 / 购买请求是否走 StoreKit 桥
 *     - Web 分支仍可用官网码（不回归）
 * 用法：node scripts/selftest-iap.js
 */

const store = Object.create(null);
global.window = global;
global.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; },
};
global.location = { search: '', hostname: 'localhost', protocol: 'http:' };
global.fetch = () => Promise.resolve({ json: () => Promise.resolve({ ok: false }) });

const listeners = Object.create(null);
global.addEventListener = (type, fn) => { (listeners[type] || (listeners[type] = [])).push(fn); };
global.dispatchEvent = (ev) => { (listeners[ev.type] || []).forEach((fn) => fn(ev)); };
global.CustomEvent = class CustomEvent { constructor(type, opts) { this.type = type; this.detail = opts && opts.detail; } };

global.Capacitor = { platform: 'ios', isNativePlatform: () => true };
const posted = [];
global.webkit = { messageHandlers: { rwIAP: {
  postMessage(msg) {
    posted.push(msg);
    queueMicrotask(() => {
      let res;
      if (msg.action === 'status') {
        res = { requestId: msg.requestId, ok: true, unlocked: false, kind: '', expiresAtMs: 0 };
      } else if (msg.action === 'products') {
        res = { requestId: msg.requestId, ok: true, products: [
          { productId: 'com.radioworkshop.app.subtitle.month', title: '月卡', price: '¥12.00' },
          { productId: 'com.radioworkshop.app.subtitle.trial1h', title: '1-Hour Trial', price: '免费' },
        ] };
      } else {
        res = { requestId: msg.requestId, ok: true, unlocked: true, kind: 'trial',
                expiresAtMs: Date.now() + 3600000, productId: 'com.radioworkshop.app.subtitle.trial1h' };
      }
      if (global.__rwIAPResponse) global.__rwIAPResponse(res);
    });
  },
} } };

require('../www/rw-config.js');
require('../www/rw-iap.js');
require('../www/rw-license.js');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  [' + extra + ']' : '')); }
}

(async () => {
  console.log('\n[0] 首次提审形态：字幕高级功能整体屏蔽');
  ok('RWFeature(subtitlePremium) = false', window.RWFeature('subtitlePremium') === false);
  ok('RWLicense.enabled() = false', window.RWLicense.enabled() === false);
  // 即使存在合法本地缓存（IAP 快照 / 官网码）也不解锁
  store['rw_subtitle_iap'] = JSON.stringify({
    kind: 'monthly', productId: 'com.radioworkshop.app.subtitle.month',
    expiresAtMs: Date.now() + 86400000, unlocked: true,
  });
  store['rw_subtitle_license'] = JSON.stringify({
    code: 'RW-SUB-TEST-TEST-TEST', type: 'monthly',
    expiresAt: new Date(Date.now() + 86400000).toISOString(), deviceId: 'test',
  });
  ok('有缓存也不解锁', window.RWLicense.isUnlocked() === false);
  ok('状态文案为空（无价格/官网引导）', window.RWLicense.status() === '', window.RWLicense.status());
  const off1 = await window.RWLicense.activate('RW-SUB-TEST-TEST-TEST');
  ok('激活码入口被拒', off1.ok === false && off1.reason === 'feature_disabled', JSON.stringify(off1));
  let reason = '';
  await window.RWLicense.purchase('month').catch((e) => { reason = e && e.reason; });
  ok('购买被拒', reason === 'feature_disabled', reason);
  reason = '';
  await window.RWLicense.restore().catch((e) => { reason = e && e.reason; });
  ok('恢复购买被拒', reason === 'feature_disabled', reason);
  const offProducts = await window.RWLicense.products();
  ok('商品列表为空', Array.isArray(offProducts) && offProducts.length === 0);
  ok('全程零 StoreKit 调用', posted.length === 0, 'posted=' + posted.length);

  // 打开开关，进入「上架后」形态
  window.RW_CONFIG.subtitlePremium = true;
  window.RWLicense.clear();

  console.log('\n[1] 原生桥识别');
  ok('RWIAP.available() = true', window.RWIAP.available() === true);
  ok('RWLicense.isIOS() = true', window.RWLicense.isIOS() === true);
  ok('初始未解锁', window.RWLicense.isUnlocked() === false);
  ok('初始文案无官网引导', !/radiolist|激活码/.test(window.RWLicense.status()), window.RWLicense.status());

  console.log('\n[2] 交易推送 → 同步权益');
  window.__rwIAPEvent({ unlocked: true, kind: 'monthly', productId: 'com.radioworkshop.app.subtitle.month',
                        expiresAtMs: Date.now() + 86400000 });
  ok('月卡解锁', window.RWLicense.isUnlocked() === true);
  ok('文案显示月卡', /月卡/.test(window.RWLicense.status()), window.RWLicense.status());
  window.__rwIAPEvent({ unlocked: true, kind: 'trial', productId: 'com.radioworkshop.app.subtitle.trial1h',
                        expiresAtMs: Date.now() - 1000 });
  ok('过期体验不解锁', window.RWLicense.isUnlocked() === false);

  console.log('\n[3] 购买 / 恢复 / 商品查询走 StoreKit 桥');
  const n0 = posted.length;
  const purchase = await window.RWLicense.purchase('trial1h');
  ok('购买结果回传', purchase && purchase.unlocked === true);
  const buy = posted.slice(n0).find((m) => m.action === 'purchase');
  ok('体验 productId 正确', buy && buy.productId === 'com.radioworkshop.app.subtitle.trial1h', buy && buy.productId);
  const n1 = posted.length;
  const restore = await window.RWLicense.restore();
  ok('恢复结果回传', restore && restore.unlocked === true);
  ok('恢复走 action=restore', posted.slice(n1).some((m) => m.action === 'restore'));
  const products = await window.RWLicense.products();
  ok('商品列表可读', products.length === 2 && /trial1h$/.test(products[1].productId));

  console.log('\n[4] iOS 不暴露激活码路径');
  const codeRes = await window.RWLicense.activate('RW-SUB-AAAA-BBBB-CCCC');
  ok('activate 被拒绝', codeRes.ok === false && codeRes.reason === 'ios_iap_only');

  console.log('\n[5] Web 分支不回归');
  global.Capacitor = { platform: 'web', isNativePlatform: () => false };
  delete global.webkit;
  store['rw_subtitle_license'] = JSON.stringify({
    code: 'RW-SUB-TEST-TEST-TEST', type: 'monthly',
    expiresAt: new Date(Date.now() + 86400000).toISOString(), deviceId: 'test',
  });
  window.RWLicense.clear();
  // clear() 会同时删 IAP 快照，重新写入 Web 码缓存
  store['rw_subtitle_license'] = JSON.stringify({
    code: 'RW-SUB-TEST-TEST-TEST', type: 'monthly',
    expiresAt: new Date(Date.now() + 86400000).toISOString(), deviceId: 'test',
  });
  ok('Web 码仍可解锁', window.RWLicense.isUnlocked() === true);
  ok('Web 文案显示码值', /RW-SUB-/.test(window.RWLicense.status()), window.RWLicense.status());

  console.log('\n' + (fail === 0 ? '✅ 全部通过' : '❌ ' + fail + ' 项失败') + `  (${pass} passed, ${fail} failed)\n`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('IAP SELFTEST CRASH:', e); process.exit(2); });
