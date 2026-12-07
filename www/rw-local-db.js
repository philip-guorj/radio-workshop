/**
 * rw-local-db.js — 电台工坊本地库适配层
 *
 * 替换上游项目的 local-db.js。对 UI 暴露相同的 window.LocalDB 接口，
 * 但底层走电台工坊的 window.StationStore（原生 SQLite 同构表 / 浏览器 IndexedDB 双驱动）。
 *
 * 关键：station-data.js 的 _loadMainListFromLocal() 会调 LocalDB.getMeta() 判断
 * 「ready 且 count>0」才走本地渲染，所以导入后必须 setMeta 标记 ready。
 */
(function () {
  'use strict';

  var S = window.StationStore;
  var _cache = null;
  var _count = null;   // 计数缓存：刚写完 4.7 万台时首次 COUNT 要等 IDB 落盘（~700ms），缓存后都是 1ms

  function store() {
    if (!S) throw new Error('StationStore 未加载（检查 engine/station-store.js 加载顺序）');
    return S;
  }
  function invalidate() {
    _cache = null;
    // 通知依赖本地库统计/投影的 UI（探索页磁贴墙/筛选栏等）
    if (typeof document !== 'undefined') {
      try { document.dispatchEvent(new CustomEvent('rw:library-changed')); } catch (e) {}
    }
  }

  // 把 StationStore 的行（可能用 uuid 键）补齐 UI 期望的同构字段
  // 投影列已经带齐 station_uuid / url_resolved 时直接返回原对象，
  // 4.7 万条全量读取能省掉 4.7 万次对象复制（主线程几百 ms）。
  function normalize(s) {
    if (!s) return s;
    if (s.station_uuid && s.url_resolved) return s;
    var out = {};
    for (var k in s) if (Object.prototype.hasOwnProperty.call(s, k)) out[k] = s[k];
    // 上游项目导出包用 stationuuid；工坊主键列叫 station_uuid —— 沿用原始 UUID，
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

    // 全量读：走 lite 投影列（26 列而非 69 列）。列表/搜索/分类只用到这些字段，
    // 真机上少序列化一半以上的数据；需要全字段（播放详情等）时用 getByUuid。
    getAll: function () {
      if (_cache) return Promise.resolve(_cache);
      return store().all({ lite: true }).then(function (rows) {
        _cache = (rows || []).map(normalize);
        if (_count === null) _count = _cache.length;
        return _cache;
      });
    },

    // 首屏一页：不等全量，只取前 N 条立刻渲染。
    // 与 getAll() 同一排序，所以这一页就是全量数组的前缀，后台补全时可原地扩充。
    page: function (offset, limit) {
      var s = store();
      var off = Math.max(0, parseInt(offset, 10) || 0);
      var lim = Math.min(Math.max(1, parseInt(limit, 10) || 120), 1000);
      if (typeof s.page !== 'function') {
        // 老驱动没有 page：退回全量后切片（行为一致，只是不省那一次读）
        return LocalDB.getAll().then(function (rows) { return rows.slice(off, off + lim); });
      }
      return s.page({ offset: off, limit: lim }).then(function (rows) {
        return (rows || []).map(normalize);
      });
    },

    getAllSync: function () {
      return _cache || [];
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

    count: function () {
      // 走 COUNT 查询（不再整表读出来数数）；结果缓存，导入后直接给已知值，不等落盘
      if (_count !== null) return Promise.resolve(_count);
      var s = store();
      var q = (typeof s.count === 'function') ? s.count() : s.all().then(function (r) { return (r || []).length; });
      return q.then(function (n) { _count = Number(n || 0); return _count; });
    },

    clear: function () {
      return store().clear().then(function () { invalidate(); _count = 0; });
    },

    // 批量导入：兼容 UI 传来的完整电台对象数组；用 StationStore.addMany 落库
    // opts: { onProgress({phase,processed,total,added,skipped}), token:{cancelled}, chunkSize }
    bulkImport: function (rows, opts) {
      if (!Array.isArray(rows) || rows.length === 0) return Promise.resolve({ imported: 0, skipped: 0 });
      var norm = rows.map(function (r) {
        var o = normalize(r);
        o.station_uuid = o.station_uuid || S.uuidOf(o.url, o.name);
        o.uuid = o.station_uuid; // StationStore 用 uuid 作 key
        return o;
      });
      return store().addMany(norm, opts || {}).then(function (res) {
        invalidate();
        _count = null; // 计数已变：先失效，下面用真实 COUNT 回填
        var imported = (res && res.added) || 0;
        var skipped = (res && res.skipped) || 0;
        // meta.count 必须是「库内总数」而不是「本次新增数」：
        // 重复导入同一份清单时 added=0，若写 0 会让 station-data 的 _localDbReady()
        // （要求 meta.count > 0）判定本地库不可用，主列表整块回退到不存在的 API。
        return LocalDB.count().catch(function () { return imported; }).then(function (n) {
          var known = Number(n || 0) || imported;
          _count = known;
          return LocalDB.setMeta({ state: 'ready', count: known, source: 'radio-workshop-import', updated_at: new Date().toISOString() })
            .then(function () {
              return { imported: imported, skipped: skipped, cancelled: !!(res && res.cancelled) };
            });
        });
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
