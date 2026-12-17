/**
 * rw-local.js — 电台工坊「本地适配层」
 *
 * 职责：让从上游项目照抄过来的 UI 模块零改动运行，但：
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

  // ============ 1b. 全局 fetch 网关：硬拦截任何指向上游项目域名的请求 ============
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
    // 本地伪 base：上游遗留代码会打 /__local__/categories、/__local__/continents，
    // 直接交给 apiFetch 就地给桩，别让它变成 404 噪音
    if (url.indexOf('/__local__') !== -1) return apiFetch(url, init);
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
  // 上游项目原版 recordListeningHistory 走 br-api 上报；工坊改为只写本地，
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
  // 上游项目 stream-router.js 的 window.StreamRouter 是 {createRouter,...}，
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
  // 电台工坊核心 = 用户导入电台。照抄的上游项目 UI 无此入口，这里提供全局函数，
  // 供「导入清单」按钮 / 设置页调用：解析 M3U/JSON/CSV → 写 LocalDB(SQLite 同构表)。
  // opts: { onProgress({phase,processed,total,added,skipped}), token:{cancelled} }
  window.rwImportStations = async function (text, filename, opts) {
    opts = opts || {};
    var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    var M = window.M3U;
    if (!M || typeof M.parse !== 'function') throw new Error('M3U 解析器未加载');
    if (onProgress) onProgress({ phase: 'parse', processed: 0, total: 0 });
    // 解析大文件（20MB+ JSON）是同步阻塞，先让进度条上屏再开工
    await new Promise(function (r) { setTimeout(r, 16); });
    var entries = M.parse(text, 'auto');
    // 取证：文本指纹（属性是否随文本一起到达 JS）+ 解析输出（属性是否被解析器丢弃）
    try {
      var _t = String(text || '');
      if (window.RW_diag) window.RW_diag('imp', 'text len=' + _t.length +
        ' tvgCountry=' + ((_t.match(/tvg-country/gi) || []).length) +
        ' tvgLogo=' + ((_t.match(/tvg-logo/gi) || []).length) +
        ' head=' + _t.slice(0, 46).replace(/[\r\n]+/g, '|'));
    } catch (e3) {}
    if (!entries || !entries.length) return { added: 0, skipped: 0, total: 0 };
    try {
      var _e0 = entries[0] || {};
      var _kc = 0, _kf = 0;
      for (var _i = 0; _i < entries.length; _i++) {
        if (entries[_i] && entries[_i].countrycode) _kc++;
        if (entries[_i] && entries[_i].favicon) _kf++;
      }
      if (window.RW_diag) window.RW_diag('imp', 'parsed=' + entries.length + ' keys=' + Object.keys(_e0).length +
        ' cc=' + _kc + ' icon=' + _kf + ' e0.cc=' + String(_e0.countrycode || '—') + ' e0.name=' + String(_e0.name || '').slice(0, 20));
    } catch (e4) {}
    if (onProgress) onProgress({ phase: 'parsed', processed: 0, total: entries.length });

    // 自检拦截：条目数上规模却一条属性都没有 —— 几乎必然是选错了同名的旧清单。
    // 事实依据（2026-12-06 真机三次）：微信里的旧清单与应用 Documents 里的正确清单
    // 文件名同为 radioworkshop-full-library.m3u8、行数同为 46984，仅体积差一倍，
    // 在 iOS 文件选择器的「最近使用」里肉眼无法区分。抽样 400 条即可判定。
    var _attrHits = 0;
    var _probeN = Math.min(entries.length, 400);
    for (var _pi = 0; _pi < _probeN; _pi++) {
      var _pe = entries[_pi] || {};
      if (_pe.countrycode || _pe.language || _pe.favicon || _pe.codec ||
          (_pe.bitrate && Number(_pe.bitrate) > 0)) { _attrHits++; }
    }
    if (entries.length >= 500 && _attrHits === 0) {
      try {
        if (window.RW_diag) window.RW_diag('imp', 'reject-no-attr len=' + String(text || '').length + ' n=' + entries.length);
      } catch (e5) {}
      var _mb = (String(text || '').length / 1048576).toFixed(1);
      throw new Error('这份清单（' + _mb + 'MB / ' + entries.length + ' 台）不含国家、语言、台标、编码等属性，'
        + '是同名旧文件的特征，已停止导入。请从「电台来源」选择带属性的最新清单。');
    }

    var rows = entries.map(function (e) {
      // 电台工坊：全字段透传。上游项目导出的电台包必须原样转入本地库，
      // 不再用白名单筛选（原来只留 17 个字段，stationuuid/votes/clickcount/geo_* 全丢）。
      var s = {};
      Object.keys(e).forEach(function (k) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') return;
        s[k] = e[k];
      });
      s.name = e.name || '未命名';
      s.url = e.url;
      s.url_resolved = e.url_resolved || e.url;
      // 沿用上游项目的原始 stationuuid，保证收藏/历史按 UUID 仍能对上
      s.station_uuid = e.station_uuid || e.stationuuid || e.uuid ||
        (window.StationStore ? window.StationStore.uuidOf(e.url, e.name) : e.url);
      s.source = e.source || 'import';
      s.import_file = filename || '';
      if (!s.stream_type && window.StreamRouter && window.StreamRouter.detectType) {
        s.stream_type = window.StreamRouter.detectType(s.url);
      }
      return s;
    });
    var res = await window.LocalDB.bulkImport(rows, {
      onProgress: onProgress, token: opts.token, replace: !!opts.replace,
    });
    return { added: res.imported, skipped: res.skipped, total: rows.length, cancelled: !!res.cancelled };
  };

  // ============ 8. 导入 UI 逻辑（配合「我的」页的导入卡片）============
  // 共用处理：把文本清单解析入库 + 更新 UI + 刷新列表 + 弹结果。
  // Web 端由 FileReader 调；iOS 端由原生文件桥读完后调。
  function _rwTr(key, data) {
    var t = window.t;
    var s = (typeof t === 'function' && key) ? (t(key) || key) : key;
    if (!s || !data) return s;
    return String(s).replace(/\{(\w+)\}/g, function (_, k) { return data[k] != null ? data[k] : _; });
  }

  // ── 导入进度浮层（全库 4.7 万台时，必须让用户看见「在动、还要多久、能取消」）──
  var _prog = { token: null, t0: 0, lastPaint: 0, openTimer: null, visible: false, beforeCount: null };

  function _p(id) { return document.getElementById(id); }

  function _progFill(pct) {
    var f = _p('rwProgFill');
    if (f) f.style.width = Math.max(0, Math.min(100, pct)) + '%';
  }

  function _progShow() {
    var el = _p('rwImportProgress');
    if (!el) return;
    el.hidden = false;
    el.classList.add('show');
    _prog.visible = true;
  }

  // ── 本地电台数量（浮层用）──
  function _progSetBase(text) {
    var el = _p('rwProgBase');
    if (el) el.textContent = text || '';
  }
  function _progFmtNum(n) { return Number(n || 0).toLocaleString('en-US'); }

  // 打开浮层时取一次「导入前」基线；若计数未就绪则不写死 0，等完成时再兜底
  function _progLoadBase() {
    var tok = _prog.token;
    if (!window.LocalDB || typeof window.LocalDB.count !== 'function') return;
    window.LocalDB.count().then(function (n) {
      if (_prog.token !== tok) return;                 // 已换一轮导入，丢弃过期结果
      if (_prog.beforeCount == null) _prog.beforeCount = Number(n || 0);
      _progSetBase(_rwTr('rwProgBase', { n: _progFmtNum(_prog.beforeCount) }));
    }).catch(function () {});
  }

  // 完成/取消后：把「原有 → 导入后（增量）」写进浮层
  function _progShowTotals() {
    if (!window.LocalDB || typeof window.LocalDB.count !== 'function') return;
    window.LocalDB.count().then(function (n) {
      var after = Number(n || 0);
      if (_prog.beforeCount == null) {                 // 基线没取到（计数很慢）：只显示当前量
        _progSetBase(_rwTr('rwProgBase', { n: _progFmtNum(after) }));
        return;
      }
      var d = after - _prog.beforeCount;
      var delta = d > 0 ? '+' + _progFmtNum(d) : (d === 0 ? '±0' : String(d));
      _progSetBase(_rwTr('rwProgAfter', {
        n: _progFmtNum(_prog.beforeCount), m: _progFmtNum(after), d: delta,
      }));
    }).catch(function () {});
  }

  function _progHide() {
    var el = _p('rwImportProgress');
    if (!el) return;
    el.classList.remove('show');
    el.hidden = true;
    _prog.visible = false;
  }

  function _progOpen(name) {
    _prog.token = { cancelled: false };
    _prog.t0 = Date.now();
    _prog.lastPaint = 0;
    _prog.visible = false;
    var title = _p('rwProgTitle');
    if (title) title.textContent = _rwTr('rwProgTitle', { name: name || '' });
    var phase = _p('rwProgPhase');
    if (phase) phase.textContent = _rwTr('rwProgReading');
    var stats = _p('rwProgStats');
    if (stats) stats.textContent = '';
    _prog.beforeCount = null;
    _progSetBase('');
    _progLoadBase();
    _progFill(0);
    var c = _p('rwProgCancel'), k = _p('rwProgClose');
    if (c) { c.hidden = false; c.disabled = false; c.textContent = _rwTr('rwProgCancel'); }
    if (k) { k.hidden = true; k.textContent = _rwTr('rwProgDoneBtn'); }
    // 小清单（几百台）秒完，浮层闪一下反而碍眼：220ms 后才亮出来
    clearTimeout(_prog.openTimer);
    _prog.openTimer = setTimeout(_progShow, 220);
  }

  function _progUpdate(d) {
    if (!_prog.token) return;
    var total = d.total || 0;
    var done = d.processed || 0;
    var pct = total ? (done / total) * 100 : 0;
    var now = Date.now();
    // 节流 120ms：写库回调很密，别把主线程花在改 DOM 上
    if (!d.final && now - _prog.lastPaint < 120 && pct < 100) return;
    _prog.lastPaint = now;
    var phaseEl = _p('rwProgPhase'), statsEl = _p('rwProgStats');
    if (d.phase === 'parse' || d.phase === 'parsed') {
      if (phaseEl) phaseEl.textContent = _rwTr('rwProgParse');
      if (statsEl) statsEl.textContent = d.phase === 'parsed'
        ? _rwTr('rwProgParsed', { n: total })
        : _rwTr('rwProgParsing');
      _progFill(d.phase === 'parsed' ? 8 : 3);
      return;
    }
    if (phaseEl) phaseEl.textContent = d.phase === 'dedupe' ? _rwTr('rwProgDedupe') : _rwTr('rwProgWriting');
    var elapsed = Math.max(0.001, (now - _prog.t0) / 1000);
    var rate = done / elapsed;
    if (statsEl) {
      statsEl.textContent = _rwTr('rwProgStats', {
        done: done.toLocaleString('en-US'),
        total: total.toLocaleString('en-US'),
        pct: Math.round(pct),
        rate: Math.round(rate).toLocaleString('en-US'),
      });
    }
    // 解析占 8%，写库占 92%，避免一开始就 0% 长时间不动
    _progFill(8 + pct * 0.92);
  }

  function _progDone(res, name, errMsg) {
    clearTimeout(_prog.openTimer);
    if (!_prog.visible && !errMsg && !(res && res.cancelled)) {
      // 小清单快速完成：不弹浮层，只在卡片副行留一行结果
      _prog.token = null;
      return;
    }
    _progShow();
    var title = _p('rwProgTitle'), phase = _p('rwProgPhase'), stats = _p('rwProgStats');
    var c = _p('rwProgCancel'), k = _p('rwProgClose');
    if (errMsg) {
      if (title) title.textContent = _rwTr('rwProgFailed');
      if (phase) phase.textContent = errMsg;
      if (stats) stats.textContent = '';
      _progFill(100);
      var f0 = _p('rwProgFill'); if (f0) f0.classList.add('err');
      // 失败时库内容未变：只回显当前量，不写成 N → N（±0）以免误读为「导入了 0 台」
      if (_prog.beforeCount == null) _progShowTotals();
      else _progSetBase(_rwTr('rwProgBase', { n: _progFmtNum(_prog.beforeCount) }));
    } else {
      var secs = ((Date.now() - _prog.t0) / 1000).toFixed(1);
      if (title) title.textContent = res.cancelled ? _rwTr('rwProgCancelled') : _rwTr('rwProgDone');
      if (phase) phase.textContent = _rwTr('rwProgResult', {
        added: res.added, skipped: res.skipped, secs: secs,
      });
      if (stats) stats.textContent = _rwTr('rwProgResultTotal', { total: res.total });
      _progShowTotals();
      _progFill(100);
    }
    if (c) c.hidden = true;
    if (k) { k.hidden = false; k.disabled = false; }
    _prog.token = null;
  }

  function rwHandleImportText(text, name, label) {
    var sub = document.getElementById('rwImportSub');
    // label 用于内置清单路径：把「来源文件 · 体积」显示出来，用户当场可判断导的是哪份
    if (sub) sub.textContent = _rwTr('rwImportImporting', { name: label || name });
    _progOpen(name);
    return window.rwImportStations(String(text || ''), name, {
      onProgress: _progUpdate,
      token: _prog.token,
    }).then(function (res) {
      if (sub) sub.textContent = _rwTr('rwImportLast', { name: name, added: res.added, skipped: res.skipped });
      _progDone(res, name);
      rwRefreshStats();
      try { if (window.rwHideOnboarding) window.rwHideOnboarding(); } catch (e) {}
      // 导入完成后必须显式激活首页并渲染推荐分类：引导层隐藏后若首页仍是空壳，
      // 用户看到的就是纯白屏（历史上多次出现的形态）。
      try {
        var _home = document.getElementById('pageHome');
        if (_home) { _home.classList.add('active'); if (_home.style.display === 'none') _home.style.display = ''; }
        var _ss = document.getElementById('stationsSection');
        if (_ss) _ss.style.display = 'none';
        if (typeof window.switchCategory === 'function') {
          window.switchCategory('recommend', document.querySelector('.category-tab[data-category="recommend"]'));
        }
      } catch (e2) { console.warn('[rw] 导入后激活首页失败:', e2); }
      // 导入后刷新主列表：触发语言筛选重渲染（若 UI 提供）
      try {
        if (typeof window.loadStations === 'function') window.loadStations();
        else if (typeof window.displayStations === 'function' && window.LocalDB) {
          window.LocalDB.getAll().then(function (rows) { window.displayStations(rows, true); });
        }
      } catch (e) { console.warn('[rw] 导入后刷新列表失败:', e); }
      return res;
    }).catch(function (err) {
      var msg = err && err.message ? err.message : String(err);
      if (sub) sub.textContent = _rwTr('rwImportError', { msg: msg });
      // 把错误留痕，便于真机排障
      try { localStorage.setItem('rw_last_import_error', name + ' → ' + msg); } catch (e) {}
      _progDone({ added: 0, skipped: 0, total: 0 }, name, msg);
      throw err;
    });
  }
  window.rwHandleImportText = rwHandleImportText;

  // 浮层按钮：取消 / 关闭（事件委托，避免依赖脚本加载顺序）
  document.addEventListener('click', function (ev) {
    var t = ev.target;
    if (!t || !t.id) return;
    if (t.id === 'rwProgCancel') {
      if (_prog.token) _prog.token.cancelled = true;
      t.disabled = true;
      t.textContent = _rwTr('rwProgCancelling');
    } else if (t.id === 'rwProgClose') {
      _progHide();
    }
  });

  // iOS 原生文件导入桥：Capacitor iOS 的 WKWebView 未实现 runOpenPanel，
  // <input type=file> 无法弹出系统选择器 → 由 AppDelegate 的 FileImportBridge 提供 UIDocumentPicker。
  //
  // 可用性判定改为「直接探测 messageHandler 是否存在」。
  // 旧实现依赖原生在 attach 时用 evaluateJavaScript 写入 _native=true，该注入是一次性的：
  // 若注入发生在 WKWebView 尚未导航到 index.html 时（文档仍是 about:blank），或 rw-local.js
  // 尚未执行时，标志被随文档销毁 / 被 `window.RWFileImport &&` 短路丢弃，且 attached 守卫
  // 使其永不再注入 → _native 恒为 false → 点击「选择清单文件」静默无反应。
  // WKUserContentController 的 handler 注册属于 configuration 层，对所有后续文档均有效，
  // 因此探测 messageHandlers 在任何加载时序下都正确。
  window.RWFileImport = {
    available: function () {
      try {
        return !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.rwFileImport);
      } catch (e) { return false; }
    },
    // 兼容旧原生包的一次性调用，保留为空实现
    _setNative: function () {},
    _fallbackWebInput: function () {
      var el = document.getElementById('rwImportFile');
      if (el) { try { el.click(); } catch (e) {} }
      else alert(_rwTr('rwImportCtrlMissing'));
    },
    pick: function () {
      // 入口即留痕：真机若再出现「点击无反应」，读 localStorage.rw_diag_tap / rw_last_pick
      // 即可区分「点击未到达 JS」与「到达但原生桥不可用」。
      try {
        localStorage.setItem('rw_last_pick', new Date().toISOString() + ' avail=' + this.available());
      } catch (e) {}
      if (!this.available()) return false;
      var self = this;
      try {
        window.__rwPickAck = false;
        window.webkit.messageHandlers.rwFileImport.postMessage({ action: 'pick' });
      } catch (e) {
        console.warn('[rw] 原生文件桥调用失败:', e);
        return false;
      }
      // 原生收到消息后若成功 present 会回写 __rwPickAck=true；
      // 700ms 内未确认（presentingVC 缺失 / present 失败）则回退 Web input，避免静默失败。
      setTimeout(function () {
        if (!window.__rwPickAck) self._fallbackWebInput();
      }, 700);
      return true;
    }
  };
  // 所有「导入」按钮统一入口：原生桥优先，回退 Web file input
  window.rwPickImportFile = function () {
    if (window.RWFileImport && window.RWFileImport.pick()) return;
    window.RWFileImport._fallbackWebInput();
  };

  // 内置清单入口：由原生直接读取应用 Documents 里已有的清单文件，绕开系统文件选择器。
  // 这是「同名旧文件误选」的根治手段 —— 文件由原生按规则挑（优先 with-meta，其次体积最大），
  // 用户的文件选择行为被完全移出链路。
  window.rwImportBundled = function () {
    if (!window.RWFileImport || !window.RWFileImport.available()) {
      alert('当前环境不支持内置清单导入（仅 App 内可用）。');
      return;
    }
    try {
      window.__rwBundledMeta = null;
      window.webkit.messageHandlers.rwFileImport.postMessage({ action: 'bundled' });
    } catch (e) {
      alert('内置清单导入调用失败：' + (e && e.message ? e.message : e));
    }
  };

  window.__rwBundledError = function (msg) {
    var m = msg || '内置清单导入失败';
    try { localStorage.setItem('rw_last_import_error', 'bundled → ' + m); } catch (e) {}
    try { if (window.RW_diag) window.RW_diag('imp', 'bundled-fail ' + m); } catch (e2) {}
    alert(m);
  };
  // 按钮点击入口（index.html / station-media.js 的导入按钮都走这里）：
  // 先落一条点击留痕，用于真机判断点击事件是否真的到达 JS。
  window.__rwTapImport = function () {
    try {
      localStorage.setItem('rw_diag_tap', JSON.stringify({
        t: new Date().toISOString(),
        handler: !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.rwFileImport),
        avail: !!(window.RWFileImport && window.RWFileImport.available && window.RWFileImport.available()),
        pick: typeof window.rwPickImportFile,
        ver: (document.querySelector('meta[name="app-version-code"]') || {}).content
      }));
    } catch (e) {}
    if (window.rwPickImportFile) window.rwPickImportFile();
  };
  // 原生读文件完成回调
  window.__rwFilePicked = function (text, name, err) {
    if (err) { alert(_rwTr('rwFileReadError') + ': ' + err); return; }
    if (!text) { alert(_rwTr('rwFileEmpty')); return; }
    // 内置清单路径：原生会先写 __rwBundledMeta{name,bytes}，据此把体积显示到副标题
    var meta = window.__rwBundledMeta;
    window.__rwBundledMeta = null;
    var label = name;
    if (meta && meta.bytes) label = name + ' · ' + (Number(meta.bytes) / 1048576).toFixed(1) + 'MB';
    var doImport = function () {
      rwHandleImportText(text, name || 'import.m3u', label).catch(function () {});
    };
    // 内置清单语义 = 用 App 自带的完整库重建本地库，因此在写入前清空。
    // 必须清空的原因：本地库按 station_uuid 建 UNIQUE 索引，addMany 走 INSERT OR IGNORE；
    // 同一批电台的 uuid 由 url+name 决定，重复导入时旧行会被整批跳过，
    // 旧行里缺失的国家/语言/台标永远不会被补上（本次真机三次失败的直接原因）。
    // 收藏与历史存于 localStorage，不受清库影响。
    if (meta && window.LocalDB && typeof window.LocalDB.clear === 'function') {
      try {
        var sub = document.getElementById('rwImportSub');
        if (sub) sub.textContent = '正在清空旧库并重建…';
      } catch (e0) {}
      window.LocalDB.clear().then(doImport).catch(doImport);
      return;
    }
    doImport();
  };

  function rwImportFileChange(input) {
    var f = input && input.files && input.files[0];
    if (!f) return;
    var sub = document.getElementById('rwImportSub');
    if (sub) sub.textContent = _rwTr('rwImportReading', { name: f.name });
    // 超大文件先确认：几万台的清单正常在 5–30MB，超过 80MB 多半是误选
    if (f.size > 80 * 1024 * 1024) {
      var mb = Math.round(f.size / 1048576);
      if (!confirm(_rwTr('rwFileTooLarge', { mb: mb }))) { input.value = ''; return; }
    }
    var reader = new FileReader();
    reader.onload = function () {
      rwHandleImportText(String(reader.result || ''), f.name).catch(function () {});
    };
    reader.onerror = function () { alert(_rwTr('rwFileReadError')); };
    reader.readAsText(f);
    input.value = '';
  }
  window.rwImportFileChange = rwImportFileChange;

  window.rwClearLibrary = function () {
    // 库大时把台数写进确认语，避免误删 4.7 万台
    var doClear = function () {
      window.LocalDB.clear().then(function () {
        rwRefreshStats();
        alert(_rwTr('rwClearDone'));
        try { if (typeof window.loadStations === 'function') window.loadStations(); } catch (e) {}
        // 清空后无内置电台 → 重新显示导入引导（不再自动 seed）
        try { if (window.rwCheckOnboarding) window.rwCheckOnboarding(); } catch (e) {}
      });
    };
    if (window.LocalDB && window.LocalDB.count) {
      window.LocalDB.count().then(function (n) {
        var msg = n > 500 ? _rwTr('rwClearConfirmN', { n: n.toLocaleString('en-US') }) : _rwTr('rwClearConfirm');
        if (confirm(msg)) doClear();
      }).catch(function () {
        if (confirm(_rwTr('rwClearConfirm'))) doClear();
      });
      return;
    }
    if (confirm(_rwTr('rwClearConfirm'))) doClear();
  };
  window.rwClearLibrary = window.rwClearLibrary;

  // ============ 本地「恒已认证」：补上 br-authenticated class ============
  // 主容器 .app-container / .bottom-nav 默认被 CSS 隐藏，仅当 body 带
  // br-authenticated 才显示（原由 user-auth.js 登录后加，工坊已剥离登录故无人加，
  // 导致进 App 全空白只剩 fixed 的迷你播放栏）。工坊 = 本地游客模式，恒视为已认证。
  // 同时满足 pure-listen.js 等模块对 body.classList.contains('br-authenticated') 的前置判断。
  function _markAuthenticated() {
    if (document.body) document.body.classList.add('br-authenticated');
  }
  _markAuthenticated();
  if (!document.body) {
    document.addEventListener('DOMContentLoaded', _markAuthenticated);
    document.addEventListener('DOMContentLoaded', function () {
      setTimeout(function () {
        _markAuthenticated();
        var authOverlay = document.querySelector('.br-auth-overlay');
        if (authOverlay) {
          authOverlay.style.display = 'none';
          authOverlay.classList.remove('br-auth-visible');
        }
      }, 0);
    });
  }

  function rwRefreshStats() {
    var el = document.getElementById('rwImportStats');
    var badge = document.getElementById('rwImportCount');
    // 该元素已脱离 data-i18n（避免数字被「加载中」覆盖），
    // 故查询期间先自行写一次本地化占位，避免英文界面闪中文
    if (el && !el.dataset.filled) el.textContent = _rwTr('rwImportStatsLoading');
    if (!window.LocalDB) return;
    window.LocalDB.count().then(function (n) {
      var num = Number(n || 0).toLocaleString('en-US');   // 千分位，4.7 万台时不至于看成 46992
      if (el) {
        el.textContent = n
          ? _rwTr('rwImportStats', { n: num })
          : _rwTr('rwImportStatsEmpty', {});
        el.dataset.filled = '1';
      }
      // 标题行常驻数量：0 台时也显示，让「空库」这个事实一眼可见
      if (badge) {
        badge.textContent = _rwTr('rwImportCount', { n: num });
        badge.setAttribute('aria-label', _rwTr('rwImportCountAria', { n: num }));
        badge.classList.toggle('is-empty', !n);
      }
    }).catch(function () {
      if (el) el.textContent = _rwTr('rwImportStatsError');
      if (badge) { badge.textContent = '—'; badge.classList.add('is-empty'); }
    });
  }
  window.rwRefreshStats = rwRefreshStats;
  document.addEventListener('DOMContentLoaded', function () {
    // 本文件在 i18n-manager.js 之前执行，此刻 window.t 尚不存在；
    // 而 defer 脚本先于 DOMContentLoaded 执行，故在这里本地化初始占位最合适。
    try {
      var el = document.getElementById('rwImportStats');
      if (el && !el.dataset.filled && window.t) el.textContent = _rwTr('rwImportStatsLoading');
    } catch (e) {}
    setTimeout(rwRefreshStats, 300);
  });

  // 语言切换后重新取词：统计文案由 _rwTr 现取，且该元素已脱离 data-i18n，
  // 不会被 applyTranslations 自动覆盖，必须在此主动刷新。
  (function () {
    function attach() {
      if (window.eventBus && typeof window.eventBus.on === 'function') {
        window.eventBus.on('language-changed', function () { try { rwRefreshStats(); } catch (e) {} });
        return true;
      }
      return false;
    }
    if (!attach()) {
      document.addEventListener('DOMContentLoaded', attach);
      setTimeout(attach, 0);
      setTimeout(attach, 400);
      setTimeout(attach, 1500);
    }
  })();

  // ============ 首次启动空库引导：无内置电台，必须先导入 ============
  // 浏览器 / WebView 都要求 file input 的 click() 由用户手势触发，无法纯自动弹窗；
  // 因此用全屏引导页在启动即问询，用户点「选择清单文件」一步完成导入。
  // ?skipOnboarding=1 供自动化测试 / 调试跳过。
  function rwCheckOnboarding() {
    var overlay = document.getElementById('rwOnboarding');
    if (!overlay) return;
    try {
      if (new URLSearchParams(location.search).get('skipOnboarding') === '1') return;
    } catch (e) {}
    if (!window.LocalDB || !window.LocalDB.count) {
      // 库适配层还没就绪：此时无法判断是否有数据，但绝不能留白屏。
      // 先显示引导（用户至少能看到界面并有导入入口），后续计数成功会自行收起。
      overlay.style.display = 'flex';
      return;
    }
    // 乐观显示：同步先把引导层打开，计数确认有电台后再隐藏。
    // 之前是"等 Promise 再决定显示"，而 iOS WKWebView 在窗口未激活时会节流定时器/
    // 延迟回调，导致引导层迟迟不出现，页面只剩空白背景，看起来就是白屏且点不动。
    overlay.style.display = 'flex';
    window.LocalDB.count().then(function (n) {
      if (n > 0) overlay.style.display = 'none';
    }).catch(function (e) {
      // 计数失败 = 本地库不可用（SQLite 建表未完成 / StationStore 未就绪）。
      // 库不可用时用户同样无法播放，保持引导层可见。
      console.warn('[rw-local] 本地库计数失败，保持导入引导:', e);
      overlay.style.display = 'flex';
    });
  }
  window.rwCheckOnboarding = rwCheckOnboarding;
  window.rwHideOnboarding = function () {
    var o = document.getElementById('rwOnboarding');
    if (o) o.style.display = 'none';
  };
  // 同步调用，不再套 setTimeout：iOS WKWebView 窗口未激活时节流定时器，
  // 250ms 的延迟可能被无限推迟，导致引导层始终不出现（=白屏）。
  document.addEventListener('DOMContentLoaded', function () { rwCheckOnboarding(); });

  // 智能打开「电台来源」：先用 settings.js 的 showSourcesPanel；
  // 旧 CSS 缓存缺 .help-overlay 样式时该面板建了却不可见，故 300ms 后检测
  // 带 data-src-panel 的面板是否【真正可见】，不可见就改用内联样式自建（不依赖 styles.css）。
  window.rwOpenSourcesSmart = function () {
    try { if (window.RW_diag) window.RW_diag('src', 'smart-open'); } catch (e0) {}
    // 已打开 → 关闭（含内联兜底面版）。若不早退，showSourcesPanel 的关闭分支执行后
    // 300ms 检测不到面板，会再建一个内联面板 —— 表现为「再点一次关不掉，反而重新弹出」。
    var inlineOpen = document.querySelector('[data-rw-src-inline="1"]');
    var panelOpen = document.querySelector('.help-panel[data-src-panel="1"]');
    if (inlineOpen || panelOpen) {
      if (inlineOpen) inlineOpen.remove();
      if (typeof window.closeSourcesPanel === 'function') {
        try { window.closeSourcesPanel(); } catch (eC) {}
      } else if (panelOpen && panelOpen.parentElement) {
        panelOpen.parentElement.remove();
      }
      try { if (window.RW_diag) window.RW_diag('src', 'smart-close'); } catch (e1) {}
      return;
    }
    var used = false;
    if (window.showSourcesPanel) {
      try { window.showSourcesPanel(); used = true; } catch (e2) { used = false; }
    }
    setTimeout(function () {
      // 找 settings.js 建出的来源面板
      var panel = document.querySelector('.help-panel[data-src-panel="1"]');
      var ov = panel ? panel.parentElement : null;
      // 关键判定：.help-overlay 必须有 display:flex（新版 styles.css 才有）。
      // 旧 CSS 缓存缺这条规则时，.help-overlay 无定位/层级/背景，面板建了也看不到 ——
      // 这种情况即使元素在 DOM 里，也要走内联兜底（内联样式自带定位，不依赖 styles.css）。
      var cssOk = ov && getComputedStyle(ov).display === 'flex';
      var visible = !!(panel && cssOk && ov.offsetWidth > 0 && ov.offsetHeight > 0);
      // 遮挡检测：元素存在且尺寸正常，仍可能被更高 z-index 的层压住（如启动引导层
      // #rwOnboarding 100000、认证浮层）。用面板中心点的命中测试判断是否真的可见，
      // 被遮挡时按不可见处理 → 走内联兜底，避免「首次点击看似无反应、需点两次」。
      if (visible) {
        try {
          var rc = panel.getBoundingClientRect();
          var hit = document.elementFromPoint(rc.left + rc.width / 2, rc.top + rc.height / 2);
          if (!hit || !(hit === panel || panel.contains(hit))) visible = false;
        } catch (eOcc) {}
      }
      if (used && visible) { try { if (window.RW_diag) window.RW_diag('src', 'smart-ok'); } catch (e3) {} return; }
      // 不可见（旧 CSS 缺样式）或函数缺失 → 兜底内联自建
      if (used) {
        // 只移除那个不可见的来源 overlay，不动其它 help-overlay（关于/设置）
        if (ov && ov.querySelector && ov.querySelector('.help-panel[data-src-panel="1"]')) ov.remove();
      }
      window.rwBuildInlineSourcesPanel();
      try { if (window.RW_diag) window.RW_diag('src', 'smart-inline'); } catch (e4) {}
    }, 300);
  };

  // 内联样式来源面板（数据来自 settings.js 的 RW_SOURCES；缺则用内置列表）
  window.rwBuildInlineSourcesPanel = function () {
    var rows = window.RW_SOURCES || [
      { key: 'breeze', icon: '📻', official: true, url: 'https://radioworkshop.ccbreeze.cloud/', nameKey: 'srcBreezeName', descKey: 'srcBreezeDesc' },
      { key: 'rb', icon: '🌐', url: 'https://www.radio-browser.info/', nameKey: 'srcRadioBrowserName', descKey: 'srcRadioBrowserDesc' },
      { key: 'radios', icon: '📡', url: 'https://www.radios.com/', nameKey: 'srcRadiosName', descKey: 'srcRadiosDesc' },
      { key: 'myradio', icon: '📡', url: 'https://www.myradio.com/', nameKey: 'srcMyRadioName', descKey: 'srcMyRadioDesc' },
      { key: 'wiki', icon: '📖', url: 'https://en.wikipedia.org/wiki/Category:Radio_stations', nameKey: 'srcWikipediaName', descKey: 'srcWikipediaDesc' },
      { key: 'import', icon: '📥', action: 'import', nameKey: 'srcImportExternalName', descKey: 'srcImportExternalDesc' }
    ];
    function t(key, def) {
      var v = (window.t ? window.t(key) : key);
      return (v && v !== key) ? v : def;
    }
    var ov = document.createElement('div');
    // 标记内联兜底面板，供 rwOpenSourcesSmart 判定「已打开 → 关闭」（否则再点会重复弹出）
    ov.setAttribute('data-rw-src-inline', '1');
    ov.style.cssText = 'position:fixed;inset:0;z-index:999999;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;';
    ov.onclick = function (e) { if (e.target === ov) ov.remove(); };
    var box = document.createElement('div');
    box.style.cssText = 'position:relative;width:88%;max-width:360px;max-height:70vh;overflow-y:auto;background:#1e293b;border:1px solid rgba(255,255,255,.1);border-radius:16px;padding:18px;box-shadow:0 8px 40px rgba(0,0,0,.6);';
    var closeB = document.createElement('button');
    closeB.textContent = '✕';
    closeB.style.cssText = 'position:absolute;top:12px;right:14px;background:none;border:none;color:#94a3b8;font-size:18px;cursor:pointer;';
    closeB.onclick = function () { ov.remove(); };
    var h = document.createElement('div');
    h.textContent = t('sourcesPanelTitle', '电台来源');
    h.style.cssText = 'color:#f0f4f8;font-size:16px;font-weight:700;margin-bottom:10px;';
    box.appendChild(closeB); box.appendChild(h);
    // 本地电台数量（与 settings.js 主面板一致，兜底面板也不能缺）
    var cnt = document.createElement('div');
    cnt.id = 'rwSrcLocalCountInline';
    cnt.setAttribute('aria-live', 'polite');
    cnt.style.cssText = 'color:#f0f4f8;font-size:13px;font-weight:600;margin-bottom:12px;font-variant-numeric:tabular-nums;';
    cnt.textContent = '…';
    box.appendChild(cnt);
    (function () {
      var num = function (n) { return Number(n || 0).toLocaleString('en-US'); };
      if (!window.LocalDB || typeof window.LocalDB.count !== 'function') return;
      window.LocalDB.count().then(function (n) {
        cnt.textContent = n
          ? t('rwSrcLocalCount', '本地电台库：{n} 台').replace('{n}', num(n))
          : t('rwSrcLocalCountEmpty', '本地电台库：0 台 · 可先导入一份清单');
      }).catch(function () {});
    })();
    rows.forEach(function (s) {
      var isImport = s.action === 'import';
      var r = document.createElement('div');
      r.style.cssText = 'padding:10px 0;border-bottom:1px solid rgba(255,255,255,.06);';
      var name = t(s.nameKey, isImport ? '导入外部清单文件' : (s.official ? '官方目录' : (s.url || '')));
      var d = t(s.descKey, '');
      var badge = s.official ? '官方' : (isImport ? '导入' : '');
      var bt = badge ? '<span style="font-size:10px;color:' + (s.official ? '#0f172a' : '#fff') + ';background:' + (s.official ? '#f0764f' : '#b0472f') + ';padding:1px 7px;border-radius:999px;margin-left:6px;vertical-align:middle;">' + badge + '</span>' : '';
      r.innerHTML =
        '<div style="font-size:15px;">' + s.icon + '</div>' +
        '<div style="color:#f0f4f8;font-size:14px;font-weight:600;">' + name + bt + '</div>' +
        (d ? '<div style="color:#94a3b8;font-size:12px;margin-top:2px;">' + d + '</div>' : '');
      if (s.url) {
        r.style.cursor = 'pointer';
        r.onclick = function () {
          ov.remove();
          if (window.RW_SRC_OPEN_EXTERNAL) window.RW_SRC_OPEN_EXTERNAL(s.url);
          else if (window.openPrivacyPolicy) window.openPrivacyPolicy(s.url);
          else { try { window.open(s.url, '_blank'); } catch (e) {} }
        };
      } else if (isImport) {
        r.style.cursor = 'pointer';
        var lbl = document.createElement('div');
        lbl.style.cssText = 'color:#f0764f;font-size:13px;margin-top:4px;';
        lbl.textContent = t(s.openKey, '选择文件') + ' ›';
        r.appendChild(lbl);
        r.onclick = function () {
          ov.remove();
          if (window.rwPickImportFile) window.rwPickImportFile();
          else { var el = document.getElementById('rwImportFile'); if (el) el.click(); }
        };
      }
      box.appendChild(r);
    });
    ov.appendChild(box);
    document.body.appendChild(ov);
  };

  console.log('[rw-local] 本地适配层已加载：API 全桩 / 恒 VIP / 无登录 / 数据源本地库 / 导入入口');
})();
