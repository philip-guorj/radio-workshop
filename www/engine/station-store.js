/**
 * RadioWorkshop · 本地电台库（双驱动）
 *  - 原生（Capacitor iOS）：capacitor-sqlite，建与寰宇听风 radiobreeze.stations 同构的表。
 *  - 浏览器 / Playwright（无 Capacitor）：回退 IndexedDB，保证 dev-server 与 verify-play 不受影响。
 * 对外接口不变：all / get / save / addMany / remove / clear + uuidOf / normUrl。
 * 台目来源：手填(manual) / M3U导入(m3u) / 清单导入(import) / 示例(sample)。
 */
(function (global) {
  'use strict';

  // ── 公共：url 归一化 + uuid（url+name 的 FNV-1a，去重用，口径不变）──
  function normUrl(url) {
    return String(url || '').trim().replace(/[.\s\-_]/g, '').toLowerCase().replace(/^https?:\/\//, '');
  }
  function uuidOf(url, name) {
    var s = normUrl(url) + '|' + String(name || '').trim().toLowerCase().replace(/[.\s\-_]/g, '');
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + ((h << 24) >>> 0))) >>> 0;
    }
    return 'rw-' + h.toString(16) + '-' + normUrl(url).length.toString(16);
  }

  var isNative = !!(global.Capacitor && global.Capacitor.isNativePlatform && global.Capacitor.isNativePlatform());

  // ─────────────────────────────────────────────
  // 驱动 A：SQLite（原生）
  // ─────────────────────────────────────────────
  function makeSqliteStore() {
    var DB = 'rw'; // capacitor-sqlite 数据库名
    var D = global.RW_SQLITE_DDL || { DDL: [], INDEXES: [], MIGRATIONS: [], COLS: [] };
    var COLS = D.COLS.slice();
    var proxy = null;
    var ready = null;

    function plugin() {
      if (proxy) return Promise.resolve(proxy);
      proxy = global.Capacitor.registerPlugin('CapacitorSQLite');
      return Promise.resolve(proxy);
    }

    // 老库升级：只补缺失列，不覆盖已有数据；重复执行安全
    function migrateColumns() {
      var M = D.MIGRATIONS || [];
      if (!M.length) return Promise.resolve();
      return proxy.query({ database: DB, statement: 'PRAGMA table_info(stations)' })
        .then(function (res) {
          var have = {};
          ((res && res.values) || []).forEach(function (r) { have[r.name] = 1; });
          var need = M.filter(function (m) { return !have[m.name]; });
          if (!need.length) return;
          // 逐条执行：单条失败不影响其他列，下次启动可重试
          var chain = Promise.resolve();
          need.forEach(function (m) {
            chain = chain.then(function () {
              return proxy.execute({ database: DB, statements: m.sql }).catch(function () {});
            });
          });
          return chain;
        }).catch(function () {});
    }

    // 建表（幂等，IF NOT EXISTS）+ 老库字段迁移
    function init() {
      if (ready) return ready;
      ready = plugin().then(function (p) {
        return p.createConnection({ database: DB, readonly: false })
          .then(function () { return p.open({ database: DB }); })
          .then(function () {
            var stmts = D.DDL.concat(D.INDEXES).join(';\n');
            return p.execute({ database: DB, statements: stmts });
          })
          .then(function () { return migrateColumns(); });
      });
      ready.catch(function () { ready = null; }); // 失败可重试
      return ready;
    }

    // SQLite 行 → 对外对象（station_uuid → uuid）
    function rowToObj(row) {
      var o = {};
      for (var i = 0; i < COLS.length; i++) o[COLS[i]] = row[COLS[i]];
      o.uuid = row.station_uuid;
      return o;
    }
    // 单元格值归一化：bool→0/1，对象/数组→JSON 字符串（SQLite 无对象类型）
    function toCell(val) {
      if (val === undefined || val === null) return undefined;
      if (typeof val === 'boolean') return val ? 1 : 0;
      if (typeof val === 'object') {
        try { return JSON.stringify(val); } catch (e) { return String(val); }
      }
      return val;
    }

    // 对外 station → INSERT 列值（全字段透传；NOT NULL 字段兜底）
    function insertValues(st) {
      var v = {};
      for (var i = 0; i < COLS.length; i++) {
        var c = COLS[i];
        var cv = toCell(st[c]);
        if (cv !== undefined) v[c] = cv;
      }
      v.station_uuid = st.station_uuid || st.uuid || st.stationuuid || uuidOf(st.url, st.name);
      v.name = st.name || '未命名';
      v.url = st.url || '';
      v.url_resolved = st.url_resolved || st.url || v.station_uuid; // CHECK 非空兜底
      return v;
    }

    return {
      _kind: 'sqlite',
      all: function () {
        return init().then(function () {
          return proxy.query({ database: DB, statement: 'SELECT * FROM stations ORDER BY id' })
            .then(function (res) { return (res && res.values ? res.values : []).map(rowToObj); });
        });
      },
      get: function (uuid) {
        return init().then(function () {
          return proxy.query({ database: DB, statement: 'SELECT * FROM stations WHERE station_uuid = ?', values: [uuid] })
            .then(function (res) { var v = res && res.values ? res.values : []; return v[0] ? rowToObj(v[0]) : null; });
        });
      },
      save: function (st) {
        var stt = insertValues(st);
        return init().then(function () {
          return proxy.query({ database: DB, statement: 'SELECT id FROM stations WHERE station_uuid = ?', values: [stt.station_uuid] })
            .then(function (res) {
              var exists = !!(res && res.values && res.values.length);
              if (exists) {
                var sets = [], vals = [];
                for (var ci = 0; ci < COLS.length; ci++) {
                  var c = COLS[ci];
                  if (c === 'id' || c === 'station_uuid' || c === 'created_at' || c === 'updated_at_ms') continue;
                  if (stt[c] !== undefined) { sets.push(c + ' = ?'); vals.push(stt[c]); }
                }
                sets.push("updated_at_ms = " + Date.now());
                vals.push(stt.station_uuid);
                return proxy.run({ database: DB, statement: 'UPDATE stations SET ' + sets.join(', ') + ' WHERE station_uuid = ?', values: vals });
              }
              return proxy.run({ database: DB, statement: 'INSERT INTO stations (' + Object.keys(stt).join(',') + ') VALUES (' + Object.keys(stt).map(function () { return '?'; }).join(',') + ')', values: Object.values(stt) });
            }).then(function () { return stt.station_uuid; });
        });
      },
      addMany: function (list) {
        return init().then(function () {
          // 取已有 station_uuid 集合（按 url 归一去重，与 IndexedDB 口径一致）
          return proxy.query({ database: DB, statement: 'SELECT station_uuid, url FROM stations' })
            .then(function (res) {
              var have = {};
              (res.values || []).forEach(function (r) { have[normUrl(r.url)] = 1; });
              var added = 0, skipped = 0, chain = Promise.resolve();
              list.forEach(function (s) {
                var key = normUrl(s.url);
                s.uuid = s.uuid || uuidOf(s.url, s.name);
                if (have[key]) { skipped++; return; }
                have[key] = 1;
                var iv = insertValues(s);
                chain = chain.then(function () {
                  return proxy.run({ database: DB,
                    statement: 'INSERT INTO stations (' + Object.keys(iv).join(',') + ') VALUES (' + Object.keys(iv).map(function () { return '?'; }).join(',') + ')',
                    values: Object.values(iv) });
                }).then(function () { added++; });
              });
              return chain.then(function () { return { added: added, skipped: skipped }; });
            });
        });
      },
      remove: function (uuid) {
        return init().then(function () {
          return proxy.run({ database: DB, statement: 'DELETE FROM stations WHERE station_uuid = ?', values: [uuid] }).then(function () { return true; });
        });
      },
      clear: function () {
        return init().then(function () {
          return proxy.run({ database: DB, statement: 'DELETE FROM stations' }).then(function () { return true; });
        });
      },
    };
  }

  // ─────────────────────────────────────────────
  // 驱动 B：IndexedDB（浏览器 / 无原生回退）
  // ─────────────────────────────────────────────
  function makeIdbStore() {
    var DB_NAME = 'rw-stations';
    var STORE = 'stations';
    var VERSION = 1;
    var _db = null;

    function open() {
      if (_db) return Promise.resolve(_db);
      return new Promise(function (resolve, reject) {
        var req = indexedDB.open(DB_NAME, VERSION);
        req.onupgradeneeded = function () {
          var db = req.result;
          if (!db.objectStoreNames.contains(STORE)) {
            var store = db.createObjectStore(STORE, { keyPath: 'uuid' });
            store.createIndex('byName', 'name');
          }
        };
        req.onsuccess = function () { _db = req.result; resolve(_db); };
        req.onerror = function () { reject(req.error); };
      });
    }

    function tx(mode, fn) {
      return open().then(function (db) {
        return new Promise(function (resolve, reject) {
          var t = db.transaction(STORE, mode);
          var st = t.objectStore(STORE);
          var out = fn(st);
          t.oncomplete = function () { resolve(out ? out.result : null); };
          t.onerror = function () { reject(t.error); };
        });
      });
    }

    return {
      _kind: 'indexeddb',
      all: function () {
        return tx('readonly', function (st) { return st.getAll(); }).then(function (r) { return r || []; });
      },
      get: function (uuid) {
        return tx('readonly', function (st) { return st.get(uuid); });
      },
      save: function (station) {
        station.uuid = station.uuid || uuidOf(station.url, station.name);
        station.updatedAt = Date.now();
        return tx('readwrite', function (st) { return st.put(station); });
      },
      addMany: function (list) {
        return open().then(function (db) {
          return new Promise(function (resolve, reject) {
            var t = db.transaction(STORE, 'readwrite');
            var st = t.objectStore(STORE);
            var added = 0, skipped = 0;
            var existing = st.getAll();
            existing.onsuccess = function () {
              var have = {};
              (existing.result || []).forEach(function (s) { have[normUrl(s.url)] = 1; });
              list.forEach(function (s) {
                var key = normUrl(s.url);
                s.uuid = s.uuid || uuidOf(s.url, s.name);
                if (have[key]) { skipped++; } else { st.put(s); have[key] = 1; added++; }
              });
            };
            t.oncomplete = function () { resolve({ added: added, skipped: skipped }); };
            t.onerror = function () { reject(t.error); };
          });
        });
      },
      remove: function (uuid) {
        return tx('readwrite', function (st) { var r = st.delete(uuid); r.onsuccess = function () { return true; }; return r; });
      },
      clear: function () {
        return tx('readwrite', function (st) { var r = st.clear(); r.onsuccess = function () { return true; }; return r; });
      },
    };
  }

  // ── 选驱动：原生优先 SQLite，否则 IndexedDB；暴露统一接口 + uuidOf/normUrl ──
  var store = isNative ? makeSqliteStore() : makeIdbStore();
  global.StationStore = {
    uuidOf: uuidOf,
    normUrl: normUrl,
    driver: store._kind,
    all: store.all,
    get: store.get,
    save: store.save,
    addMany: store.addMany,
    remove: store.remove,
    clear: store.clear,
  };
})(window);

