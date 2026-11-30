/**
 * RadioWorkshop · 本地电台库
 * 自包含，IndexedDB 持久化。不连任何后端、不继承任何全球目录。
 * 台目来源：手填(manual) / M3U导入(m3u) / 示例清单(sample)。
 */
(function (global) {
  'use strict';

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

  // uuid：url 归一化后的 FNV-1a 哈希（去重用，对齐 station-import 的 url 规范化口径）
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

  function tx(mode, fn) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(STORE, mode);
        var st = t.objectStore(STORE);
        var done = {};
        var out = fn(st);
        t.oncomplete = function () { resolve(out === undefined ? (done.ok || null) : out); };
        t.onerror = function () { reject(t.error); };
        if (out && out.onsuccess !== undefined) out.onsuccess = function () { done.ok = out.result; };
      });
    });
  }

  global.StationStore = {
    uuidOf: uuidOf,
    normUrl: normUrl,

    all: function () {
      return tx('readonly', function (st) {
        var r = st.getAll();
        r.onsuccess = function () { return r.result || []; };
        return r;
      });
    },

    get: function (uuid) {
      return tx('readonly', function (st) {
        var r = st.get(uuid);
        r.onsuccess = function () { return r.result; };
        return r;
      });
    },

    // upsert：按 uuid（url+name 去重）写入；已存在则合并
    save: function (station) {
      station.uuid = station.uuid || uuidOf(station.url, station.name);
      station.updatedAt = Date.now();
      return tx('readwrite', function (st) {
        var r = st.put(station);
        r.onsuccess = function () { return station; };
        return r;
      });
    },

    // 批量导入：返回 {added, skipped}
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
              if (have[key]) { skipped++; } else {
                st.put(s); have[key] = 1; added++;
              }
            });
          };
          t.oncomplete = function () { resolve({ added: added, skipped: skipped }); };
          t.onerror = function () { reject(t.error); };
        });
      });
    },

    remove: function (uuid) {
      return tx('readwrite', function (st) {
        var r = st.delete(uuid);
        r.onsuccess = function () { return true; };
        return r;
      });
    },

    clear: function () {
      return tx('readwrite', function (st) {
        var r = st.clear();
        r.onsuccess = function () { return true; };
        return r;
      });
    },
  };
})(window);
