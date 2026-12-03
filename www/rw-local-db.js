/**
 * rw-local-db.js — 电台工坊本地库适配层
 *
 * 替换寰宇听风的 local-db.js。对 UI 暴露相同的 window.LocalDB 接口，
 * 但底层走电台工坊的 window.StationStore（原生 SQLite 同构表 / 浏览器 IndexedDB 双驱动）。
 *
 * 关键：station-data.js 的 _loadMainListFromLocal() 会调 LocalDB.getMeta() 判断
 * 「ready 且 count>0」才走本地渲染，所以导入后必须 setMeta 标记 ready。
 */
(function () {
  'use strict';

  var S = window.StationStore;
  var _cache = null;

  function store() {
    if (!S) throw new Error('StationStore 未加载（检查 engine/station-store.js 加载顺序）');
    return S;
  }
  function invalidate() { _cache = null; }

  // 把 StationStore 的行（可能用 uuid 键）补齐 UI 期望的同构字段
  function normalize(s) {
    if (!s) return s;
    var out = {};
    for (var k in s) if (Object.prototype.hasOwnProperty.call(s, k)) out[k] = s[k];
    // 寰宇听风导出包用 stationuuid；工坊主键列叫 station_uuid —— 沿用原始 UUID，
    // 否则收藏/历史记录按 UUID 回查时对不上（原本会重新生成 rw-xxx，导致记录丢失）
    if (!out.station_uuid && out.stationuuid) out.station_uuid = out.stationuuid;
    if (!out.station_uuid && out.uuid) out.station_uuid = out.uuid;
    if (!out.station_uuid && out.url) out.station_uuid = S.uuidOf(out.url, out.name);
    if (!out.url_resolved && out.url) out.url_resolved = out.url;
    return out;
  }

  var LocalDB = {
    isAvailable: function () { return !!S; },

    open: function () { return Promise.resolve(true); },

    getAll: function () {
      if (_cache) return Promise.resolve(_cache);
      return store().all().then(function (rows) {
        _cache = (rows || []).map(normalize);
        return _cache;
      });
    },

    getByUuid: function (uuid) {
      if (!uuid) return Promise.resolve(null);
      return store().get(uuid).then(function (r) { return r ? normalize(r) : null; });
    },

    search: function (opts) {
      opts = opts || {};
      return LocalDB.getAll().then(function (rows) {
        var out = rows.filter(function (r) {
          if (opts.country && String(r.countrycode || '').toUpperCase() !== String(opts.country).toUpperCase()) return false;
          if (opts.language && String(r.language || '').toLowerCase().indexOf(String(opts.language).toLowerCase()) === -1) return false;
          if (opts.keyword) {
            var kw = String(opts.keyword).toLowerCase();
            var hay = ((r.name || '') + ' ' + (r.country || '') + ' ' + (r.language || '') + ' ' + (r.tags || '') + ' ' + (r.codec || '')).toLowerCase();
            if (hay.indexOf(kw) === -1) return false;
          }
          return true;
        });
        if (opts.limit > 0) out = out.slice(0, opts.limit);
        return out;
      });
    },

    count: function () { return store().all().then(function (r) { return (r || []).length; }); },

    clear: function () {
      return store().clear().then(function () { invalidate(); });
    },

    // 批量导入：兼容 UI 传来的完整电台对象数组；用 StationStore.addMany 落库
    bulkImport: function (rows) {
      if (!Array.isArray(rows) || rows.length === 0) return Promise.resolve({ imported: 0, skipped: 0 });
      var norm = rows.map(function (r) {
        var o = normalize(r);
        o.station_uuid = o.station_uuid || S.uuidOf(o.url, o.name);
        o.uuid = o.station_uuid; // StationStore 用 uuid 作 key
        return o;
      });
      return store().addMany(norm).then(function (res) {
        invalidate();
        var imported = (res && res.added) || norm.length;
        var skipped = (res && res.skipped) || 0;
        return LocalDB.setMeta({ state: 'ready', count: imported, source: 'radio-workshop-import', updated_at: new Date().toISOString() })
          .then(function () { return { imported: imported, skipped: skipped }; });
      });
    },

    getMeta: function () {
      try {
        var raw = localStorage.getItem('rw_localdb_meta');
        return Promise.resolve(raw ? JSON.parse(raw) : null);
      } catch (e) { return Promise.resolve(null); }
    },

    setMeta: function (meta) {
      try { localStorage.setItem('rw_localdb_meta', JSON.stringify(meta)); } catch (e) {}
      return Promise.resolve(meta);
    },

    // UI 若调用 downloadFromUrl（下载全量），电台工坊无此场景 → 明确拒绝，避免误连 br-api
    downloadFromUrl: function () {
      return Promise.reject(new Error('电台工坊不从远程下载电台库，请用「导入清单」'));
    },
  };

  window.LocalDB = LocalDB;
  console.log('[rw-local-db] LocalDB 适配层已加载（底层 StationStore 同构库）');
})();
