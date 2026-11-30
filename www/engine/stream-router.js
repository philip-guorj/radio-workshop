/**
 * RadioWorkshop · 精简流路由引擎
 * 自包含，不复用寰宇听风的 40 文件耦合引擎。
 * 借鉴其已验证思路：按流类型选 handler → 输出统一 playableUrl。
 *
 * 代理引擎：复用寰宇听风 br-api 的流代理（仅当技术转发，不继承其全球目录）：
 *   直连不可达 / CORS 受限 / 国内墙外源 → 走 br 代理；其余直连。
 * 目录：本 App 不继承任何全球电台库（空库起步，用户自加台）。
 */
(function (global) {
  'use strict';

  // 代理引擎（技术转发，非目录继承）。可被 app-config.js 覆盖。
  var PROXY_BASE = (global.RW_PROXY_BASE || '').replace(/\/$/, '');
  // 受限/CORS 问题域名 → 强制走代理（借鉴 station-hls 的 _CORS_BAD 经验，精简版）
  var FORCE_PROXY_HOSTS = [
    'breezeradio.com.cn',
  ];

  function hostOf(url) {
    try { return new URL(url, location.href).hostname.toLowerCase(); } catch (e) { return ''; }
  }

  function detectType(url) {
    if (!url) return 'generic';
    var s = String(url).toLowerCase();
    if (s.indexOf('.m3u8') >= 0) return 'hls';
    if (s.indexOf('.aac') >= 0) return 'aac_direct';
    if (s.indexOf('.ogg') >= 0 || s.indexOf('.opus') >= 0) return 'ogg';
    if (s.indexOf('.mp3') >= 0) return 'mp3_direct';
    if (/:\d{4,5}\//.test(s)) return 'icecast';
    return 'generic';
  }

  // 是否强制走代理（受限域名 / http 流在 iOS App 内）
  function shouldProxy(url) {
    if (!url) return false;
    var h = hostOf(url);
    if (FORCE_PROXY_HOSTS.some(function (d) { return h === d || h.indexOf(d) >= 0; })) return true;
    return false;
  }

  // HTTPS 升级
  function upgradeHttps(url) {
    if (!url) return url;
    if (url.indexOf('http://') === 0) return 'https://' + url.substring(7);
    return url;
  }

  function proxyUrl(url) {
    if (!PROXY_BASE) return url;
    return PROXY_BASE + encodeURIComponent(url);
  }

  /**
   * resolve(station) → { url, type, proxied, platform }
   *  web(IAP/网页/模拟器)：HLS→hls.js 直连（受限走代理）；其余直连（http→https 升级）
   *  native(Capacitor iOS)：HLS→原生/hls.js；受限走代理；其余直连
   */
  function resolve(station) {
    var url = (station && (station.url_resolved || station.url)) || '';
    var type = (station && station.stream_type) || detectType(url);
    var proxied = false;

    if (!url) return { url: '', type: type, proxied: false, platform: 'web' };

    // 受限域名 或 HLS 在受限源 → 走代理引擎
    if (shouldProxy(url)) {
      return { url: proxyUrl(upgradeHttps(url)), type: type, proxied: true, platform: 'web' };
    }

    // http 流在 HTTPS 上下文（iOS App 内 / 网页）→ 升级 https，失败再降级代理
    var upgraded = upgradeHttps(url);
    var isHls = type === 'hls';
    var isNative = !!(global.Capacitor && global.Capacitor.isNativePlatform && global.Capacitor.isNativePlatform());

    return {
      url: upgraded,
      type: type,
      proxied: false,
      // native 端 HLS 走原生桥（若接入）否则 hls.js；web 端 hls.js
      platform: isNative ? 'native' : 'web',
      // 标记 http→https 是否可能失败（调用方可 catch 后换代理重试）
      upgradedFromHttp: url !== upgraded,
      fallbackProxy: PROXY_BASE ? proxyUrl(upgraded) : null,
    };
  }

  global.StreamRouter = {
    detectType: detectType,
    resolve: resolve,
    shouldProxy: shouldProxy,
    hostOf: hostOf,
    setProxyBase: function (b) { PROXY_BASE = (b || '').replace(/\/$/, ''); },
  };
})(window);
