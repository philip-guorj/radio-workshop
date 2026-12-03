/**
 * rw-local.js — 电台工坊「本地适配层」
 *
 * 职责：让从寰宇听风照抄过来的 UI 模块零改动运行，但：
 *   1) 零请求 breezeradio.com.cn / br-api（所有 /api/ 调用就地返回本地数据或空桩）
 *   2) 零付费入口（Entitlement 恒 VIP，showVipPrompt 恒 no-op）
 *   3) 零登录（isLoggedIn 恒 true 的本地用户，auth 接口桩）
 *   4) 数据源走电台工坊本地库 window.StationStore（SQLite / IndexedDB 双驱动）
 *
 * 必须在所有业务脚本之前加载（普通 <script>，非 defer），提供它们依赖的全部全局：
 *   getApiUrl / apiFetch / authApiFetch / fetchWithTimeout / escapeHtml
 *   Entitlement / getAuthToken / isLoggedIn / getUserInfo / getDeviceId / getOrCreateDeviceId
 *   checkAuthStatus / showLogin / closeLogin / logout / isVip / FavGroupsSync
 */
(function () {
  'use strict';

  // ============ 1. 工具 ============
  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  window.escapeHtml = escapeHtml;
  window._escapeHtml = escapeHtml;
  window.t = window.t || function (k) { return k; }; // i18n-manager 加载前的兜底

  var LOCAL_BASE = '/__local__'; // 伪 base，绝不解析到真实域名
  window.getApiUrl = function () { return LOCAL_BASE; };
  window._apiManager = { getApiBaseUrl: function () { return LOCAL_BASE; } };

  // ============ 1b. 全局 fetch 网关：硬拦截任何指向寰宇听风域名的请求 ============
  // 兜底红线：即使某个模块硬编码了 br-api 绝对 URL 绕过 apiFetch，也在这里被拦下。
  // 放行：用户自己导入的电台流（任意其它域名）、本地资源。
  var _BR_HOSTS = /(^|\/\/)([a-z0-9.-]*breezeradio\.com\.cn|[a-z0-9.-]*globalbreezeradio\.com)(\/|$|:)/i;
  var _LOCAL_PROXY = /localhost:3000/i;
  // 字幕实时转写是独立 Worker，不是 br-api：放行（用户买码解锁，不碰任何账号/VIP）
  var _SUBTITLE_WORKER = /^https:\/\/subtitle\.breezeradio\.com\.cn\//i;
  var _nativeFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    if (_SUBTITLE_WORKER.test(url)) return _nativeFetch(input, init);
    if (_BR_HOSTS.test(url) || _LOCAL_PROXY.test(url)) {
      // 返回空成功桩，绝不真正外联
      return Promise.resolve({
        ok: true, status: 200, redirected: false,
        json: function () { return Promise.resolve({ ok: true, data: [], status: 'ok' }); },
        text: function () { return Promise.resolve(''); },
        arrayBuffer: function () { return Promise.resolve(new ArrayBuffer(0)); },
      });
    }
    return _nativeFetch(input, init);
  };
  // 代理探测桩：不连 br 代理，电台流直连（用户自己的台）
  window.autoDetectProxy = function () { return Promise.resolve(''); };
  // 图标代理桩：直接用 favicon 原地址，不走任何代理
  window._iconProxyUrl = function (u) { return u; };

  // ============ 2. 本地空桩数据（供 stats/categories/top/recommend 等 UI 消费）============
  var EMPTY = {
    stats: { total: 0, online: 0, countries: 0, languages: 0 },
    list: [],
    data: [],
  };

  /**
   * apiFetch：所有 API 请求就地返回 Response 形状，绝不发真实网络请求。
   * 目录类端点优先走本地库（LocalDB.getAll），其余返回空桩。
   */
  async function apiFetch(url, options, timeout) {
    var u = String(url || '');
    var path = u;
    var qi = u.indexOf('?');
    if (qi !== -1) path = u.slice(0, qi);
    // 剥掉可能的伪 base
    if (path.indexOf(LOCAL_BASE) === 0) path = path.slice(LOCAL_BASE.length) || '/';

    function jsonResponse(obj, status) {
      return Promise.resolve({
        ok: true, status: status || 200,
        json: function () { return Promise.resolve(obj); },
        text: function () { return Promise.resolve(JSON.stringify(obj)); },
      });
    }

    // 目录/列表类：从本地库取，映射成 UI 期望的 {data:[...]} / 裸数组
    if (/\/stations\/top|\/stations\/similar|\/stations\/more|\/stations\/by|\/discovery|\/recommend|\/stations\/?$|\/stations\/|\/station\//.test(path)) {
      var rows = await (window.LocalDB && window.LocalDB.getAll ? window.LocalDB.getAll() : Promise.resolve([]));
      if (/\/similar/.test(path)) return jsonResponse({ data: rows.slice(0, 12) });
      if (/\/top/.test(path)) return jsonResponse({ data: rows.slice(0, 24) });
      return jsonResponse({ data: rows, stations: rows, count: rows.length });
    }
    if (/\/stats/.test(path)) {
      var n = window.LocalDB && window.LocalDB.count ? await window.LocalDB.count() : 0;
      return jsonResponse({ total: n, online: n, countries: 0, languages: 0, data: { total: n } });
    }
    if (/\/categories/.test(path)) return jsonResponse({ data: [], categories: [] });
    if (/\/date-status/.test(path)) return jsonResponse({ is_weekend: false, data: {} });
    if (/\/playlists/.test(path)) return jsonResponse({ data: [], playlists: [] });
    if (/\/location|\/nearby/.test(path)) return jsonResponse({ data: null, status: 'ok' });
    if (/\/connectivity|\/ping|\/health/.test(path)) return jsonResponse({ status: 'ok', online: true });
    if (/\/translate/.test(path)) return jsonResponse({ data: { translated: '' }, translated: '' });
    if (/\/me\/entitlement/.test(path)) return jsonResponse({ is_vip: true, vip: true, status: 'ok' });
    // 其余（rum/audio、usage/event、share/log、 stations/report、checkin、icon…）：静默成功
    return jsonResponse({ ok: true, status: 'ok', data: [] });
  }
  window.apiFetch = apiFetch;
  window.authApiFetch = apiFetch;
  window.fetchWithTimeout = function (url, ms) { return apiFetch(url, {}, ms); };

  // ============ 3. 账号桩：直接本地通过，无登录/无云同步 ============
  var LOCAL_USER = { name: '本地用户', email: '', id: 'local', created_at: '', last_login: '' };
  var deviceId = (function () {
    var id = 'rw-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    try {
      var k = 'rw_device_id';
      var v = localStorage.getItem(k);
      if (!v) { localStorage.setItem(k, id); v = id; }
      return v;
    } catch (e) { return id; }
  })();
  window.getDeviceId = function () { return deviceId; };
  window.getOrCreateDeviceId = function () { return deviceId; };
  window.getAuthToken = function () { return null; };
  window.isLoggedIn = function () { return false; }; // 走游客路径，UI 走本地库，不弹登录
  window.getUserInfo = function () { return LOCAL_USER; };
  window.checkAuthStatus = function () { return Promise.resolve({ status: 'ok', valid: true }); };
  window.showLogin = function () { /* 电台工坊无登录 */ };
  window.closeLogin = function () { /* no-op */ };
  window.dismissAuth = function () { /* no-op */ };
  window.logout = function () { /* no-op */ };
  window.deleteAccount = function () { /* no-op */ };
  window.syncFavorites = function () { return Promise.resolve(); };
  window.mergeFavoritesFromCloud = function () { return Promise.resolve(); };
  window.downloadFavoritesFromCloud = function () { return Promise.resolve(); };
  window.fetchListeningHistory = function (limit, offset) {
    try {
      var raw = JSON.parse(localStorage.getItem(LOCAL_HISTORY_KEY) || '[]');
      var list = Array.isArray(raw) ? raw.slice() : [];
      list.sort(function (a, b) { return (b._t || 0) - (a._t || 0); });
      var off = Math.max(0, Number(offset) || 0);
      var lim = Number(limit) || 50;
      return Promise.resolve({ data: list.slice(off, off + lim), status: 'ok' });
    } catch (e) { return Promise.resolve({ data: [], status: 'ok' }); }
  };
  window.fetchTopStations = function () { return Promise.resolve([]); };
  window.mergeDeviceHistory = function () { return Promise.resolve(); };
  window.mergeDeviceHistoryOnce = function () { return Promise.resolve(); };
  window.getLocalListenTotalSec = function () { return 0; };

  // ============ 本地播放历史（电台工坊：纯 localStorage，无服务端） ============
  // 寰宇听风原版 recordListeningHistory 走 br-api 上报；工坊改为只写本地，
  // 供主页「最近收听」栏目与「收听历史」页使用。字段与 station-history._norm 对齐。
  var LOCAL_HISTORY_KEY = 'brListeningHistory';
  var LOCAL_HISTORY_MAX = 200;
  function _saveLocalHistoryRecord(stationId, duration, stationName, stationMeta) {
    try {
      var history = JSON.parse(localStorage.getItem(LOCAL_HISTORY_KEY) || '[]');
      if (!Array.isArray(history)) history = [];
      var now = Date.now();
      var tenMinAgo = now - 10 * 60 * 1000;
      var idx = -1;
      for (var i = 0; i < history.length; i++) {
        if (String(history[i].station_id) === String(stationId) && history[i]._t > tenMinAgo) { idx = i; break; }
      }
      var meta = (stationMeta && typeof stationMeta === 'object') ? stationMeta : {};
      var patch = {
        station_id: String(stationId),
        duration: Math.round(duration || 0),
        source: 'play',
        name: String(stationName || meta.name || '').substring(0, 100),
        _t: now
      };
      var url = meta.url_resolved || meta.url || meta.r || '';
      if (url) patch.url_resolved = String(url).substring(0, 500);
      if (meta.favicon || meta.f) patch.favicon = String(meta.favicon || meta.f).substring(0, 500);
      if (meta.countrycode || meta.cc) patch.countrycode = String(meta.countrycode || meta.cc).substring(0, 8);
      if (meta.country || meta.c) patch.country = String(meta.country || meta.c).substring(0, 80);
      if (idx >= 0) {
        for (var k in patch) if (Object.prototype.hasOwnProperty.call(patch, k)) history[idx][k] = patch[k];
      } else {
        history.unshift(patch);
        if (history.length > LOCAL_HISTORY_MAX) history = history.slice(0, LOCAL_HISTORY_MAX);
      }
      localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(history));
    } catch (e) { /* 存储不可用不影响播放 */ }
  }
  window.recordListeningHistory = function (stationId, duration, source, sessionId, stationName, stationMeta) {
    if (!stationId || stationId === 'undefined' || stationId === 'null') return Promise.resolve(null);
    _saveLocalHistoryRecord(stationId, duration, stationName, stationMeta);
    return Promise.resolve(null);
  };

  // ============ 4. 权益桩：恒 VIP、无付费弹窗、无门控 ============
  var Entitlement = {
    platform: function () { return 'web'; },
    isVip: function () { return true; },
    isTrial: function () { return false; },
    isEnforced: function () { return false; },
    isDeviceLevel: function () { return false; },
    getVipExpire: function () { return null; },
    getVipRemainingDays: function () { return null; },
    getVipPermanent: function () { return true; },
    freeLimit: function () { return Infinity; },
    canLoadMore: function () { return true; },
    guardLoadMore: function (cb) { if (typeof cb === 'function') cb(); },
    showVipPrompt: function () { /* 电台工坊无付费 */ return false; },
    inviteBlockMessage: function () { return ''; },
    deviceId: function () { return deviceId; },
    refresh: function () { return Promise.resolve(); },
    bindDeviceEntitlement: function () { return Promise.resolve({ ok: true }); },
    onUpgrade: null,
  };
  window.Entitlement = Entitlement;
  window.isVip = function () { return true; };

  // ============ 5. 收藏云同步桩：本地收藏，无云 ============
  window.FavGroupsSync = {
    enabled: false,
    sync: function () { return Promise.resolve(); },
    pull: function () { return Promise.resolve(); },
    push: function () { return Promise.resolve(); },
    on: function () {},
    off: function () {},
  };

  // ============ 5b. 已移除功能的空桩（防残留调用报错）============
  // 电台工坊已彻底删除：行为统计/响度上报/云同步/定位/服务器状态/排行。
  // 保留函数名与空实现，兼容 fork 代码中散落的 guard 调用（window.xxx && xxx()）。
  window.trackBehavior = {
    event: function () {},
    pageView: function () {},
    click: function () {},
    custom: function () {},
  };
  window.LoudnessCollector = { onPlay: function () {}, onStop: function () {}, flush: function () {} };
  window.AudioRUM = { recordExit: function () {}, record: function () {}, flush: function () {} };
  window.mineSyncFavorites = function () { return Promise.resolve(); };
  window.getGeoStationLang = function (cb) { if (typeof cb === 'function') cb(null); };
  window._brServerStatus = null;

  // ============ 6. 引擎兼容 shim ============
  // 寰宇听风 stream-router.js 的 window.StreamRouter 是 {createRouter,...}，
  // 而 stream-diagnose.js 期待顶层 detectType。补一个惰性兼容方法。
  (function () {
    var R = window.StreamRouter;
    if (R && typeof R.detectType !== 'function') {
      R.detectType = function (url) {
        var u = String(url || '').toLowerCase();
        if (/\.m3u8(\?|$)/.test(u)) return 'hls';
        if (/\.m3u(\?|$)/.test(u)) return 'm3u';
        if (/icecast|shoutcast/.test(u)) return 'icecast';
        return 'direct';
      };
    }
  })();

  // ============ 7. 导入入口：把清单文件写入本地库 ============
  // 电台工坊核心 = 用户导入电台。照抄的寰宇听风 UI 无此入口，这里提供全局函数，
  // 供「导入清单」按钮 / 设置页调用：解析 M3U/JSON/CSV → 写 LocalDB(SQLite 同构表)。
  window.rwImportStations = async function (text, filename) {
    var M = window.M3U;
    if (!M || typeof M.parse !== 'function') throw new Error('M3U 解析器未加载');
    var entries = M.parse(text, 'auto');
    if (!entries || !entries.length) return { added: 0, skipped: 0, total: 0 };
    var rows = entries.map(function (e) {
      // 电台工坊：全字段透传。寰宇听风导出的电台包必须原样转入本地库，
      // 不再用白名单筛选（原来只留 17 个字段，stationuuid/votes/clickcount/geo_* 全丢）。
      var s = {};
      Object.keys(e).forEach(function (k) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') return;
        s[k] = e[k];
      });
      s.name = e.name || '未命名';
      s.url = e.url;
      s.url_resolved = e.url_resolved || e.url;
      // 沿用寰宇听风的原始 stationuuid，保证收藏/历史按 UUID 仍能对上
      s.station_uuid = e.station_uuid || e.stationuuid || e.uuid ||
        (window.StationStore ? window.StationStore.uuidOf(e.url, e.name) : e.url);
      s.source = e.source || 'import';
      s.import_file = filename || '';
      if (!s.stream_type && window.StreamRouter && window.StreamRouter.detectType) {
        s.stream_type = window.StreamRouter.detectType(s.url);
      }
      return s;
    });
    var res = await window.LocalDB.bulkImport(rows);
    return { added: res.imported, skipped: res.skipped, total: rows.length };
  };

  // ============ 8. 导入 UI 逻辑（配合「我的」页的导入卡片）============
  function rwImportFileChange(input) {
    var f = input && input.files && input.files[0];
    if (!f) return;
    var sub = document.getElementById('rwImportSub');
    if (sub) sub.textContent = '正在导入 ' + f.name + ' …';
    var reader = new FileReader();
    reader.onload = function () {
      window.rwImportStations(String(reader.result || ''), f.name).then(function (res) {
        if (sub) sub.textContent = '上次导入 ' + f.name + '：新增 ' + res.added + ' / 跳过 ' + res.skipped;
        rwRefreshStats();
        // 导入后刷新主列表：触发语言筛选重渲染（若 UI 提供）
        try {
          if (typeof window.loadStations === 'function') window.loadStations();
          else if (typeof window.displayStations === 'function' && window.LocalDB) {
            window.LocalDB.getAll().then(function (rows) { window.displayStations(rows, true); });
          }
        } catch (e) { console.warn('[rw] 导入后刷新列表失败:', e); }
        alert('导入完成：新增 ' + res.added + ' 台，跳过 ' + res.skipped + ' 台（重复）');
      }).catch(function (err) {
        if (sub) sub.textContent = '导入失败：' + (err && err.message ? err.message : err);
        alert('导入失败：' + (err && err.message ? err.message : err));
      });
    };
    reader.onerror = function () { alert('读取文件失败'); };
    reader.readAsText(f);
    input.value = '';
  }
  window.rwImportFileChange = rwImportFileChange;

  window.rwClearLibrary = function () {
    if (!confirm('确定清空本地电台库？此操作不可撤销。')) return;
    window.LocalDB.clear().then(function () {
      rwRefreshStats();
      alert('已清空本地电台库');
      try { if (typeof window.loadStations === 'function') window.loadStations(); } catch (e) {}
    });
  };

  // ============ 本地「恒已认证」：补上 br-authenticated class ============
  // 主容器 .app-container / .bottom-nav 默认被 CSS 隐藏，仅当 body 带
  // br-authenticated 才显示（原由 user-auth.js 登录后加，工坊已剥离登录故无人加，
  // 导致进 App 全空白只剩 fixed 的迷你播放栏）。工坊 = 本地游客模式，恒视为已认证。
  // 同时满足 pure-listen.js 等模块对 body.classList.contains('br-authenticated') 的前置判断。
  function _markAuthenticated() {
    if (document.body) document.body.classList.add('br-authenticated');
  }
  _markAuthenticated();
  if (!document.body) document.addEventListener('DOMContentLoaded', _markAuthenticated);

  function rwRefreshStats() {
    var el = document.getElementById('rwImportStats');
    if (!el || !window.LocalDB) return;
    window.LocalDB.count().then(function (n) {
      el.textContent = '本地电台库：' + n + ' 台' + (n ? ' · 已可离线播放' : ' · 请导入清单开始');
    }).catch(function () { el.textContent = '本地电台库：读取失败'; });
  }
  window.rwRefreshStats = rwRefreshStats;
  document.addEventListener('DOMContentLoaded', function () { setTimeout(rwRefreshStats, 300); });

  console.log('[rw-local] 本地适配层已加载：API 全桩 / 恒 VIP / 无登录 / 数据源本地库 / 导入入口');
})();
