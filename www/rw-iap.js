/**
 * rw-iap.js — 电台工坊 iOS 高级功能（实时字幕）IAP 桥
 *
 * 只在 Capacitor iOS 原生环境生效；浏览器/PWA 下 RWIAP.available() === false，
 * 字幕继续走官网激活码（radioworkshop.ccbreeze.cloud）。
 *
 * 原生侧：ios/App/App/AppDelegate.swift 的 IAPBridge（message handler: rwIAP）
 * 产品：com.radioworkshop.app.subtitle.month / .trial1h
 */
(function () {
  'use strict';

  var seq = 0;
  var pending = Object.create(null);

  function capacitor() { return window.Capacitor || {}; }

  function isIOSNative() {
    try {
      var c = capacitor();
      if (typeof c.isNativePlatform === 'function' && c.isNativePlatform()) {
        return String(c.platform || '').toLowerCase() === 'ios';
      }
      return String(c.platform || '').toLowerCase() === 'ios';
    } catch (e) { return false; }
  }

  function handler() {
    try {
      return (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.rwIAP) || null;
    } catch (e) { return null; }
  }

  function available() { return isIOSNative() && !!handler(); }

  function call(action, payload, timeoutMs) {
    return new Promise(function (resolve, reject) {
      function send() {
        var h = handler();
        if (!h) { reject({ reason: 'bridge_unavailable' }); return; }
        var id = ++seq;
        var timer = setTimeout(function () {
          delete pending[id];
          reject({ reason: 'timeout', action: action });
        }, timeoutMs || 15000);
        pending[id] = { resolve: resolve, reject: reject, timer: timer };
        var msg = { action: action, requestId: id };
        if (payload) {
          for (var k in payload) {
            if (Object.prototype.hasOwnProperty.call(payload, k)) msg[k] = payload[k];
          }
        }
        try { h.postMessage(msg); }
        catch (e) {
          clearTimeout(timer);
          delete pending[id];
          reject({ reason: 'post_failed', message: String(e) });
        }
      }

      // WebView 注入 handler 略晚于页面脚本；原生环境下短暂等待，避免首屏误判。
      if (isIOSNative() && !handler()) {
        var tries = 0;
        var t = setInterval(function () {
          tries++;
          if (handler()) { clearInterval(t); send(); }
          else if (tries >= 40) { clearInterval(t); reject({ reason: 'bridge_unavailable' }); }
        }, 100);
        return;
      }
      send();
    });
  }

  // 原生 evaluateJavaScript 回调入口（payload 是原生序列化的 JSON 对象）
  window.__rwIAPResponse = function (res) {
    if (!res) return;
    var p = pending[res.requestId];
    if (!p) return;
    clearTimeout(p.timer);
    delete pending[res.requestId];
    if (res.ok) p.resolve(res); else p.reject(res);
  };

  // 原生交易监听推送：转成本地事件，由 rw-license.js 落缓存
  window.__rwIAPEvent = function (state) {
    if (!state) return;
    try {
      window.dispatchEvent(new CustomEvent('rw:license-changed', { detail: state }));
    } catch (e) { /* 老 WebView 无 CustomEvent：忽略 */ }
  };

  window.RWIAP = {
    isIOSNative: isIOSNative,
    available: available,
    status: function () { return call('status'); },
    products: function () { return call('products'); },
    purchase: function (id) { return call('purchase', { productId: id }, 30000); },
    restore: function () { return call('restore', {}, 30000); },
  };
})();
