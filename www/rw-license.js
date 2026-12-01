/**
 * rw-license.js — 电台工坊「实时英文字幕」权益闸门
 *
 * 总闸：window.RWFeature('subtitlePremium')（见 rw-config.js）。
 *   关闭 → 字幕高级功能整体不存在：恒不解锁、不查 StoreKit、购买/恢复/激活一律拒绝。
 *   打开 → 两条互斥路径：
 *   ① iOS 原生（IAP）：StoreKit 交易是真相源，RWIAP 桥读权益，本地只缓存快照供同步判定；
 *      月卡 ¥12/月 + 1 小时体验（Tier 0），带「恢复购买」。
 *   ② Web / PWA（官网码）：radioworkshop.ccbreeze.cloud 买码 → 输入 → 官网校验 → 本地缓存到期。
 *
 * 之所以同步暴露 isUnlocked()：subtitle-client.js 用它决定 CC 按钮显隐，
 * 必须是同步布尔值，不能每次都等异步 StoreKit 查询。
 */
(function () {
  'use strict';

  var SHOP = 'https://radioworkshop.ccbreeze.cloud';
  var KEY = 'rw_subtitle_license';    // Web 激活码缓存 { code, type, expiresAt, deviceId }
  var IAP_KEY = 'rw_subtitle_iap';    // iOS IAP 快照 { kind, productId, expiresAtMs, unlocked }
  var _cache = null;
  var _iap = null;

  /** 首提屏蔽开关：与 rw-config.js / AppDelegate.IAPBridge.featureEnabled 同值。 */
  function featureOn() {
    return !!(window.RWFeature && window.RWFeature('subtitlePremium'));
  }

  function ios() {
    return !!(window.RWIAP && typeof window.RWIAP.isIOSNative === 'function' && window.RWIAP.isIOSNative());
  }
  function bridgeReady() {
    return !!(window.RWIAP && typeof window.RWIAP.available === 'function' && window.RWIAP.available());
  }

  // ---------- Web 激活码缓存 ----------
  function read() {
    if (_cache) return _cache;
    try {
      var raw = localStorage.getItem(KEY);
      _cache = raw ? JSON.parse(raw) : null;
    } catch (e) { _cache = null; }
    return _cache;
  }
  function write(obj) {
    _cache = obj || null;
    try {
      if (obj) localStorage.setItem(KEY, JSON.stringify(obj));
      else localStorage.removeItem(KEY);
    } catch (e) { /* 隐私模式下内存缓存仍生效 */ }
  }

  // ---------- iOS IAP 快照 ----------
  function readIap() {
    if (_iap) return _iap;
    try {
      var raw = localStorage.getItem(IAP_KEY);
      _iap = raw ? JSON.parse(raw) : null;
    } catch (e) { _iap = null; }
    return _iap;
  }
  function writeIap(state) {
    if (!state) { _iap = null; }
    else {
      var exp = Number(state.expiresAtMs) || 0;
      _iap = {
        kind: state.kind || '',
        productId: state.productId || '',
        expiresAtMs: exp,
        unlocked: !!state.unlocked && exp > Date.now(),
      };
    }
    try {
      if (_iap) localStorage.setItem(IAP_KEY, JSON.stringify(_iap));
      else localStorage.removeItem(IAP_KEY);
    } catch (e) { /* 忽略存储失败 */ }
  }
  function applyIapState(state) {
    if (!state || typeof state !== 'object') return;
    writeIap(state);
  }

  function deviceId() {
    try { return (window.getOrCreateDeviceId && window.getOrCreateDeviceId()) || ''; } catch (e) { return ''; }
  }

  /** 同步解锁判定：本地缓存未过期即视为有权（Worker 额度/网络另算） */
  function isUnlocked() {
    if (!featureOn()) return false;
    if (ios()) {
      var s = readIap();
      return !!(s && s.unlocked && Number(s.expiresAtMs) > Date.now());
    }
    var c = read();
    if (!c || !c.expiresAt) return false;
    return Date.now() < new Date(c.expiresAt).getTime();
  }

  /** 「我的」页状态文案 */
  function statusText() {
    if (!featureOn()) return '';
    if (ios()) {
      var s = readIap();
      if (!s || !s.unlocked || Number(s.expiresAtMs) <= Date.now()) {
        return '未开通 · 实时英文字幕为高级功能';
      }
      var left = Number(s.expiresAtMs) - Date.now();
      var h = Math.floor(left / 3600000);
      var d = Math.floor(h / 24);
      var remain = d > 0 ? (d + ' 天 ' + (h % 24) + ' 小时') : (h + ' 小时 ' + Math.floor(left % 3600000 / 60000) + ' 分');
      return (s.kind === 'monthly' ? '月卡' : '1 小时体验') + ' · 剩余 ' + remain;
    }
    var c = read();
    if (!c) return '未激活 · 在官网 radioworkshop.ccbreeze.cloud 获取激活码';
    var left2 = new Date(c.expiresAt).getTime() - Date.now();
    if (left2 <= 0) return '已过期（' + c.code + '）· 请重新获取激活码';
    var h2 = Math.floor(left2 / 3600000);
    var d2 = Math.floor(h2 / 24);
    var remain2 = d2 > 0 ? (d2 + ' 天 ' + (h2 % 24) + ' 小时') : (h2 + ' 小时 ' + Math.floor(left2 % 3600000 / 60000) + ' 分');
    return (c.type === 'trial' ? '体验码' : '30 天月卡') + ' · ' + c.code + ' · 剩余 ' + remain2;
  }

  /**
   * 刷新权益。iOS 走 StoreKit；Web 走官网状态接口。
   * 返回 Promise，并可选回调（subtitle-client.js 的 loadStatus 用）。
   */
  function refresh(cb) {
    var done = function (v) { if (typeof cb === 'function') cb(v); };
    if (!featureOn()) { done(false); return Promise.resolve(null); }
    if (ios()) {
      if (!bridgeReady()) { done(isUnlocked()); return Promise.resolve(null); }
      return window.RWIAP.status().then(function (s) {
        applyIapState(s);
        done(!!s.unlocked);
        return s;
      }).catch(function () {
        done(isUnlocked());
        return null;
      });
    }
    var c = read();
    if (!c || !isUnlocked()) {
      done(isUnlocked());
      return Promise.resolve(null);
    }
    return fetch(SHOP + '/api/license/status?code=' + encodeURIComponent(c.code) + '&deviceId=' + encodeURIComponent(deviceId()), {
      credentials: 'omit',
    }).then(function (r) { return r.json(); }).then(function (res) {
      if (res && res.ok && res.expiresAt) write(Object.assign({}, c, { expiresAt: res.expiresAt }));
      done(isUnlocked());
      return res;
    }).catch(function () {
      done(isUnlocked());
      return null;
    });
  }

  /** Web 激活码入口（iOS 下禁用，避免任何「自有码解锁」入口） */
  function activate(code) {
    if (!featureOn()) return Promise.resolve({ ok: false, reason: 'feature_disabled' });
    if (ios()) return Promise.resolve({ ok: false, reason: 'ios_iap_only' });
    var clean = String(code || '').trim().toUpperCase();
    if (!clean) return Promise.resolve({ ok: false, reason: 'empty_code' });
    return fetch(SHOP + '/api/license/activate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: clean, deviceId: deviceId() }),
      credentials: 'omit',
    }).then(function (r) { return r.json(); }).then(function (res) {
      if (res.ok && res.expiresAt) {
        write({ code: clean, type: res.type, expiresAt: res.expiresAt, deviceId: deviceId() });
      }
      return res;
    }).catch(function () {
      return { ok: false, reason: 'network_error' };
    });
  }

  /** iOS：调起 App 内购买；productId = 'month' | 'trial1h' */
  function purchase(productId) {
    if (!featureOn()) return Promise.reject({ reason: 'feature_disabled' });
    if (!ios() || !bridgeReady()) return Promise.reject({ reason: 'ios_iap_only' });
    var id = String(productId || 'month') === 'trial1h'
      ? 'com.radioworkshop.app.subtitle.trial1h'
      : 'com.radioworkshop.app.subtitle.month';
    return window.RWIAP.purchase(id).then(function (s) { applyIapState(s); return s; });
  }

  /** iOS：恢复购买（StoreKit 官方机制，满足 3.1.2(a)） */
  function restore() {
    if (!featureOn()) return Promise.reject({ reason: 'feature_disabled' });
    if (!ios() || !bridgeReady()) return Promise.reject({ reason: 'ios_iap_only' });
    return window.RWIAP.restore().then(function (s) { applyIapState(s); return s; });
  }

  function products() {
    if (!featureOn()) return Promise.resolve([]);
    if (!ios() || !bridgeReady()) return Promise.resolve([]);
    return window.RWIAP.products().then(function (res) { return (res && res.products) || []; })
      .catch(function () { return []; });
  }

  function clear() { write(null); writeIap(null); }

  // 原生交易监听推送的状态：detail 带 unlocked / expiresAtMs 才认，避免自有事件递归。
  window.addEventListener('rw:license-changed', function (e) {
    if (!featureOn() || !ios()) return;
    var d = e && e.detail;
    if (d && typeof d.unlocked === 'boolean' && typeof d.expiresAtMs === 'number') applyIapState(d);
  });

  // 首屏预热：iOS 刚启动时本地快照可能为空/过期，异步拉一次 StoreKit。
  try {
    if (featureOn() && ios() && bridgeReady()) refresh();
  } catch (e) { /* ignore */ }

  window.RWLicense = {
    enabled: featureOn,
    isUnlocked: isUnlocked,
    activate: activate,
    status: statusText,
    refresh: refresh,
    clear: clear,
    purchase: purchase,
    restore: restore,
    products: products,
    isIOS: ios,
    getCode: function () { var c = read(); return c ? c.code : ''; },
  };
})();
