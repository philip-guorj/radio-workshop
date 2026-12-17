/**
 * RadioWorkshop · 本地电台库（双驱动）
 *  - 原生（Capacitor iOS）：capacitor-sqlite，建与上游项目 radiobreeze.stations 同构的表。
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

  // ── 列表投影列 ──
  // 卡片渲染 / 分类筛选 / 搜索 / 播放只用到这些字段，表里却有 69 列。
  // 真机上「47k 行 × 69 列」的 SELECT * 过 JS↔原生桥要序列化几十 MB JSON，
  // 是首屏慢的主因；只取这 26 列能把首屏数据量砍到约三分之一。
  // 未列出的列（loudness_*/audio_* 分析产物、时间戳等）仍可用 get(uuid) 取全字段。
  var LIST_COLS = [
    'station_uuid', 'stationuuid', 'name', 'url', 'url_resolved', 'homepage', 'favicon',
    'tags', 'country', 'countrycode', 'state', 'language', 'languagecodes',
    'codec', 'bitrate', 'hls', 'votes', 'clickcount', 'lastcheckok',
    'content_type', 'stream_type', 'is_active', 'quality_score', 'audio_ok', 'audio_type', 'delay_ms',
    // lastchecktime：卡片圆点着色靠它判「数据是否新鲜」。缺此列 → checkAge 恒为 Infinity
    // → isFresh 恒 false → 即使 delay_ms 有值也一律落灰（2026-12-08 修）。
    'lastchecktime',
  ];

  var isNative = !!(global.Capacitor && global.Capacitor.isNativePlatform && global.Capacitor.isNativePlatform());

  // ── 诊断 / 超时工具（模块级，SQLite 各阶段共用）─────────────────────
  // CapacitorSQLite 的部分桥接调用在异常状态下既不 resolve 也不 reject（静默悬挂），
  // 因此所有关键步骤都套超时，避免整个本地库通路永久 pending。
  // 诊断留痕：写 localStorage（真机可直接取容器里的 localstorage.sqlite3 解码）。
  // 早前版本把诊断发到 webkit.messageHandlers.rwDiag，但该 handler 已随诊断代码移除，
  // 导致所有「超时/异常」记录被静默丢弃，无法定位真机上「写得进、读不出」的位置。
  var DIAG_KEY = 'rw_diag_v31';
  var DIAG_MAX = 80;
  function diagDb(tag, msg) {
    try {
      var arr = [];
      try { arr = JSON.parse(localStorage.getItem(DIAG_KEY) || '[]') || []; } catch (e2) { arr = []; }
      var line = (Date.now() % 100000) + ' ' + tag + (msg == null || msg === '' ? '' : ' ' + String(msg).slice(0, 160));
      arr.push(line);
      // 只保留尾部 N 条：真机启动会写入大量 ok，超时/异常更有价值，故截断时优先保留非 ok
      if (arr.length > DIAG_MAX) {
        var bad = arr.filter(function (x) { return x.indexOf(' ok') === -1; });
        var good = arr.filter(function (x) { return x.indexOf(' ok') !== -1; });
        arr = bad.slice(-DIAG_MAX).concat(good.slice(-Math.max(0, DIAG_MAX - Math.min(bad.length, DIAG_MAX))));
        arr = arr.slice(-DIAG_MAX);
      }
      localStorage.setItem(DIAG_KEY, JSON.stringify(arr));
    } catch (e) {}
  }
  // 暴露给其它脚本（首屏装载、导入流程）写同一条留痕，便于一次性取回完整时间线
  try { global.RW_diag = diagDb; } catch (e) {}
  // 计时包装：记录「开始/结束/耗时」，并把超时标记透传给调用方
  function timed(promise, label, logOk) {    var t0 = Date.now();
    return Promise.resolve(promise).then(function (v) {
      if (logOk !== false) diagDb('ok', label + ' ' + (Date.now() - t0) + 'ms');
      return v;
    }, function (e) {
      diagDb('err', label + ' ' + (Date.now() - t0) + 'ms :: ' + ((e && e.message) || e));
      throw e;
    });
  }
  function withTimeout(promise, ms, label) {
    return new Promise(function (resolve) {
      var done = false;
      var timer = setTimeout(function () {
        if (!done) { done = true; diagDb('timeout', label); resolve({ __timeout: true, __label: label }); }
      }, ms);
      Promise.resolve(promise).then(function (v) {
        if (!done) { done = true; clearTimeout(timer); diagDb('ok', label); resolve(v); }
      }, function (e) {
        if (!done) { done = true; clearTimeout(timer); diagDb('err', label + ' :: ' + ((e && e.message) || e)); resolve({ __error: e, __label: label }); }
      });
    });
  }

  // ─────────────────────────────────────────────
  // 驱动 A：SQLite（原生）
  // ─────────────────────────────────────────────
  function makeSqliteStore() {
    var DB = 'rw'; // capacitor-sqlite 数据库名
    var D = global.RW_SQLITE_DDL || { DDL: [], INDEXES: [], MIGRATIONS: [], COLS: [] };
    var COLS = D.COLS.slice();
    // 投影列按实际表结构求交集：老库缺列时不至于让整条查询报 "no such column"
    var listCols = LIST_COLS.filter(function (c) { return COLS.indexOf(c) !== -1; });
    if (!listCols.length) listCols = COLS.slice();
    var proxy = null;

    // CapacitorSQLite 的结果数组在最前面塞了一条 {"ios_columns":[列名...]} 的列信息伪行
    // （iOS 实现 UtilsSQLCipher.fetchColumnInfo：先 append columnData，再 append 每行 rowData）。
    // 此前多处兜底把它掩盖了，实际影响是实打实的：
    //   · COUNT(*) 读到伪行 → 恒为 0 → 首页判空、导入引导层永不收起；
    //   · 分页/全量读取每页多一条空记录 → all-lite 恒比真实行数多 1（46,985 vs 46,984）。
    // 统一在 query 出口剥离，调用点不必各自判断。
    function stripColInfo(vals) {
      if (!vals) return [];
      if (!Array.isArray(vals)) return [vals];
      var out = [];
      for (var i = 0; i < vals.length; i++) {
        var r = vals[i];
        if (r && typeof r === 'object' && !Array.isArray(r) &&
            Object.prototype.hasOwnProperty.call(r, 'ios_columns')) continue;
        out.push(r);
      }
      return out;
    }

    // 所有查询统一走这里：剥离列信息伪行后再交给上层
    function q(o) {
      return proxy['query'](o).then(function (res) {
        if (res && Array.isArray(res.values)) res.values = stripColInfo(res.values);
        return res;
      });
    }
    var ready = null;

    function plugin() {
      if (proxy) return Promise.resolve(proxy);
      var Cap = global.Capacitor;
      // Capacitor 6 的原生插件 proxy 在 Capacitor.Plugins 上；
      // registerPlugin() 在部分精简 bridge 中不存在（真机曾报 is not a function）。
      // 多层探测，任一可用即可，避免整站因 API 差异崩溃。
      try {
        if (Cap && Cap.Plugins && Cap.Plugins.CapacitorSQLite) {
          proxy = Cap.Plugins.CapacitorSQLite;
        } else if (Cap && typeof Cap.registerPlugin === 'function') {
          proxy = Cap.registerPlugin('CapacitorSQLite');
        } else if (global.CapacitorSQLite) {
          proxy = global.CapacitorSQLite;
        }
      } catch (e) {
        proxy = null;
      }
      if (!proxy) return Promise.reject(new Error('CapacitorSQLite 插件不可用（bridge 未提供）'));
      return Promise.resolve(proxy);
    }

    // 老库升级：只补缺失列，不覆盖已有数据；重复执行安全
    function migrateColumns() {
      var M = D.MIGRATIONS || [];
      if (!M.length) return Promise.resolve();
      return q({ database: DB, statement: 'PRAGMA table_info(stations)', values: [] })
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
      // CapacitorSQLite 的连接 API 在「连接已存在」时不会 reject，而是静默悬挂
      // （既不 resolve 也不 reject）。原生侧连接跨页面重载存活，因此 JS 重新 init()
      // 时极易悬挂，使整条 SQLite 通路永久 pending —— 实测表现为：
      // 导入无反应、引导层不消失、库表不创建。
      // 这里对连接类调用加超时兜底：超时/报错都继续后续步骤（连接大概率已可用），
      // 由 execute 给出最终判定，失败则按既有逻辑降级 IndexedDB。
      ready = plugin().then(function (p) {
        var _t0 = Date.now();
        diagDb('i', 'init-start ddl=' + (D.DDL || []).length + ' idx=' + (D.INDEXES || []).length + ' mig=' + (D.MIGRATIONS || []).length + ' cols=' + COLS.length);
        return withTimeout(p.createConnection({ database: DB, readonly: false }), 2000, 'createConnection')
          .then(function () { return withTimeout(p.open({ database: DB }), 2000, 'open'); })
          // 建表逐条 run：多语句 execute 与批量 executeSet 在本项目实测均不可靠
          // （前者之后 query 悬挂，后者 DDL 不生效），单条 run 最稳。
          .then(function () {
            var list = D.DDL.concat(D.INDEXES);
            var chain = Promise.resolve();
            list.forEach(function (sql, i) {
              chain = chain.then(function () {
                return withTimeout(p.run({ database: DB, statement: sql, values: [] }), 8000, 'ddl-' + i)
                  .then(function (r) {
                    if (r && r.__error) diagDb('ddl-item-err', i + ' :: ' + ((r.__error && r.__error.message) || r.__error));
                    else if (r && r.__timeout) diagDb('ddl-item-timeout', String(i));
                  });
              });
            });
            return chain;
          })
          .then(function () { return withTimeout(migrateColumns(), 4000, 'migrate'); })
          .then(function () { diagDb('i', 'init-done ' + (Date.now() - _t0) + 'ms'); });
      });
      ready.catch(function () { ready = null; }); // 失败可重试
      return ready;
    }

    // SQLite 行 → 对外对象（station_uuid → uuid）
    // cols 为空 = 全字段（get / 兜底路径）；传投影列时只拷这些键。
    function rowToObj(row, cols) {
      var o = {};
      var src = cols || COLS;
      for (var i = 0; i < src.length; i++) o[src[i]] = row[src[i]];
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
        if (c === 'id') continue; // 自增主键不显式写入（多行 VALUES 同列要求）
        var cv = toCell(st[c]);
        if (cv !== undefined) v[c] = cv;
      }
      v.station_uuid = st.station_uuid || st.uuid || st.stationuuid || uuidOf(st.url, st.name);
      v.name = st.name || '未命名';
      v.url = st.url || '';
      v.url_resolved = st.url_resolved || st.url || v.station_uuid; // CHECK 非空兜底
      return v;
    }

    // 一批 station → 单条多行 INSERT（列取并集，缺列交给 SQLite 默认值）
    // 多行 VALUES 比逐条 run 少几个数量级的 bridge 往返：4.7 万条约 24 次调用即可写完。
    function buildInsertStmt(rows, replace) {
      var cols = [], seen = {};
      var vals = rows.map(function (r) {
        var v = insertValues(r);
        Object.keys(v).forEach(function (k) {
          if (!seen[k]) { seen[k] = 1; cols.push(k); }
        });
        return v;
      });
      // replace=true：同一 station_uuid 已存在时用新数据覆盖（用于「电台包更新」）。
      // 默认 IGNORE：重复导入同一份清单时不改动已有行（保留旧行为）。
      var sql = (replace ? 'INSERT OR REPLACE INTO stations (' : 'INSERT OR IGNORE INTO stations (') + cols.join(',') + ') VALUES ' +
        vals.map(function () {
          return '(' + cols.map(function () { return '?'; }).join(',') + ')';
        }).join(',');
      var flat = [];
      vals.forEach(function (v) {
        for (var i = 0; i < cols.length; i++) {
          var x = v[cols[i]];
          flat.push(x === undefined ? null : x);
        }
      });
      return { statement: sql, values: flat, colCount: cols.length };
    }

    // 测试钩子：node:sqlite 下可直接验证多行 INSERT 与真实表结构的兼容性
    if (!global.RW_StationSQL) global.RW_StationSQL = {};
    global.RW_StationSQL.buildInsertStmt = buildInsertStmt;
    global.RW_StationSQL.insertValues = insertValues;
    global.RW_StationSQL.COLS = COLS;

    // 分批读投影列：真机上一次性过桥 4.7 万行 × 26 列（约 27MB JSON）会长时间占住主线程，
    // 拆成每批 4000 行（约 1MB），批间让出一帧，滚动/动画不被打断。结果与一次性读完全一致。
    function readAllBatched(cols) {
      var BATCH = 1500;   // 1500 行 × 26 列 ≈ 0.4MB/批：过桥序列化更短，避免大结果集卡住桥接
      var out = [];
      function step(off) {
        var sql = 'SELECT ' + cols.join(',') + ' FROM stations ORDER BY id LIMIT ? OFFSET ?';
        var batchP = q({ database: DB, statement: sql, values: [BATCH, off] });
        // 每批套超时：任一 query 静默悬挂都会让整次全量读取永久 pending（真机表现＝首页永远空）
        return withTimeout(batchP, 10000, 'all-batch@' + off).then(function (res) {
          if (res && res.__timeout) {
            var err = new Error('全量读取超时 @offset=' + off + '（已读 ' + out.length + ' 行）');
            err.__batchTimeout = true;
            throw err;
          }
          if (res && res.__error) {
            var e2 = new Error('全量读取失败 @offset=' + off + ' :: ' + ((res.__error && res.__error.message) || res.__error));
            e2.__batchTimeout = true;
            throw e2;
          }
          var rows = ((res && res.values) || []).map(function (r) { return rowToObj(r, cols); });
          for (var i = 0; i < rows.length; i++) out.push(rows[i]);
          if (rows.length < BATCH) {
            diagDb('ok', 'all-read ' + out.length + 'rows/' + (off + rows.length) + 'off');
            return out;
          }
          return new Promise(function (r) { setTimeout(r, 0); })
            .then(function () { return step(off + rows.length); });
        });
      }
      return step(0);
    }

    // 兜底读：小页循环（800 行/页）。批读超时或失败时启用，
    // 任一页失败即停止并返回已读部分 —— 宁可少几台，也不要让首页整块空白。
    function readAllByPage(cols) {
      var PAGE = 800, MAX = 120, out = [];
      function step(off, n) {
        if (n >= MAX) return Promise.resolve(out);
        var sql = 'SELECT ' + cols.join(',') + ' FROM stations ORDER BY id LIMIT ? OFFSET ?';
        return withTimeout(q({ database: DB, statement: sql, values: [PAGE, off] }), 10000, 'all-page@' + off)
          .then(function (res) {
            if (!res || res.__timeout || res.__error) {
              diagDb('err', 'all-page-stop @' + off + ' got=' + out.length);
              return out;
            }
            var rows = ((res.values) || []).map(function (r) { return rowToObj(r, cols); });
            for (var i = 0; i < rows.length; i++) out.push(rows[i]);
            if (rows.length < PAGE) { diagDb('i', 'all-page-done ' + out.length + 'rows'); return out; }
            return new Promise(function (r) { setTimeout(r, 0); })
              .then(function () { return step(off + rows.length, n + 1); });
          });
      }
      return step(0, 0);
    }

    return {
      _kind: 'sqlite',
      // opts.lite=true → 只取列表投影列；首屏与全量列表都走这条
      all: function (opts) {
        var cols = (opts && opts.lite) ? listCols : null;
        var t0 = Date.now();
        return init().then(function () {
          if (cols) return readAllBatched(cols);
          return q({ database: DB, statement: 'SELECT * FROM stations ORDER BY id', values: [] })
            .then(function (res) { return ((res && res.values) || []).map(function (r) { return rowToObj(r, null); }); });
        }).then(function (rows) {
          if (cols) diagDb('ok', 'all-lite ' + rows.length + 'rows ' + (Date.now() - t0) + 'ms');
          return rows;
        }).catch(function (err) {
          if (!cols) throw err;
          // 批读超时/失败：改用小页兜底（不再走更重的全列查询——同样会卡）
          if (err && err.__batchTimeout) {
            diagDb('err', 'all-lite ' + (Date.now() - t0) + 'ms :: ' + err.message + ' → 转小页兜底');
            return readAllByPage(cols);
          }
          // 老库缺投影列：退回全列（宁可慢一点，也别让 guard 把整站降级到 IndexedDB）
          diagDb('err', 'all-lite-fallback ' + ((err && err.message) || err));
          return q({ database: DB, statement: 'SELECT * FROM stations ORDER BY id', values: [] })
            .then(function (res) { return ((res && res.values) || []).map(function (r) { return rowToObj(r, null); }); });
        });
      },
      // 分页读：真机首屏只取一页（默认 120 行 × 26 列），毫秒级返回，
      // 不必等 4.7 万行全量过桥。顺序与 all() 一致（ORDER BY id），
      // 因此「首屏这一页」就是全量数组的前缀，后台补全时可以原地扩充。
      page: function (opts) {
        opts = opts || {};
        var limit = Math.min(Math.max(1, parseInt(opts.limit, 10) || 120), 1000);
        var offset = Math.max(0, parseInt(opts.offset, 10) || 0);
        var t0 = Date.now();
        return init().then(function () {
          var sql = 'SELECT ' + listCols.join(',') + ' FROM stations ORDER BY id LIMIT ? OFFSET ?';
          return withTimeout(q({ database: DB, statement: sql, values: [limit, offset] }), 15000, 'page@' + offset)
            .then(function (r) {
              if (r && (r.__timeout || r.__error)) {
                var er = new Error('page 超时/失败 @' + offset);
                er.__timeout = !!(r && r.__timeout);
                throw er;
              }
              return ((r && r.values) || []).map(function (x) { return rowToObj(x, listCols); });
            })
            .then(function (rows) {
              diagDb('ok', 'page' + offset + ' ' + rows.length + 'rows ' + (Date.now() - t0) + 'ms');
              return rows;
            })
            .catch(function (e) {
              diagDb('err', 'page' + offset + ' ' + (Date.now() - t0) + 'ms :: ' + ((e && e.message) || e));
              // 已超时：不再发第二条可能同样悬挂的查询，直接返回空交给上层
              if (e && e.__timeout) return [];
              return q({ database: DB, statement: 'SELECT * FROM stations ORDER BY id LIMIT ? OFFSET ?', values: [limit, offset] })
                .then(function (res) { return ((res && res.values) || []).map(function (r) { return rowToObj(r, null); }); });
            });
        });
      },
      get: function (uuid) {
        return init().then(function () {
          return q({ database: DB, statement: 'SELECT * FROM stations WHERE station_uuid = ?', values: [uuid] })
            .then(function (res) { var v = res && res.values ? res.values : []; return v[0] ? rowToObj(v[0]) : null; });
        });
      },
      save: function (st) {
        var stt = insertValues(st);
        return init().then(function () {
          return q({ database: DB, statement: 'SELECT id FROM stations WHERE station_uuid = ?', values: [stt.station_uuid] })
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
      addMany: function (list, opts) {
        opts = opts || {};
        var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
        var token = opts.token || null;
        var total = (list && list.length) || 0;
        var isCancelled = function () { return !!(token && token.cancelled); };
        return init().then(function () {
          // 去重完全交给 UNIQUE INDEX(idx_stations_uuid) + INSERT OR IGNORE。
          // 不再做全表 SELECT 预查询：CapacitorSQLite 的连接在部分状态下 query 会
          // 静默悬挂（返回 thenable 但永不 settle），使整个导入永久无响应。
          var pending = [];
          for (var i = 0; i < total; i++) {
            var s = list[i];
            if (!s) continue;
            s.station_uuid = s.station_uuid || s.uuid || uuidOf(s.url, s.name);
            s.uuid = s.station_uuid;
            pending.push(s);
          }
          if (onProgress) {
            onProgress({ phase: 'dedupe', processed: 0, total: total, added: 0, skipped: 0 });
          }
          var added = 0, pos = 0;
          var ROWS_PER_STMT = 100;   // 100 行 × ~25 列 ≈ 2500 绑定参数（SQLite 上限 32766）
          var STMTS_PER_CALL = 20;   // 每次 executeSet 2000 行，一个事务
          function step() {
            if (isCancelled() || pos >= pending.length) return Promise.resolve();
            var slice = pending.slice(pos, pos + ROWS_PER_STMT * STMTS_PER_CALL);
            var set = [];
            for (var j = 0; j < slice.length; j += ROWS_PER_STMT) {
              var stmt = buildInsertStmt(slice.slice(j, j + ROWS_PER_STMT), !!opts.replace);
              set.push({ statement: stmt.statement, values: stmt.values });
            }
            var done = pos + slice.length;
            return proxy.executeSet({ database: DB, set: set, transaction: true }).then(function (r) {
              var ch = 0;
              if (r && r.changes) ch = (r.changes.changes != null ? r.changes.changes : r.changes);
              added += Number(ch) || 0;
              pos = done;
              if (onProgress) {
                onProgress({ phase: 'write', processed: pos, total: total, added: added, skipped: 0 });
              }
              return step();
            });
          }
          return step().then(function () {
            return { added: added, skipped: Math.max(0, total - added), cancelled: isCancelled() };
          });
        });
      },
      count: function () {
        var t0 = Date.now();
        return init().then(function () {
          return withTimeout(q({ database: DB, statement: 'SELECT COUNT(*) AS n FROM stations', values: [] }), 15000, 'count')
            .then(function (res) {
              if (res && res.__timeout) { diagDb('err', 'count timeout ' + (Date.now() - t0) + 'ms'); throw new Error('count 超时'); }
              // 别名差异：CapacitorSQLite 在不同平台/版本下可能返回 {n:..} / {"COUNT(*)":..} / [[n]]，
              // 这里按「先取别名 n，再取首个数值列」兜底。
              // 真正让 count 恒为 0 的原因不是别名，而是结果首行的 ios_columns 列信息伪行，
              // 已在 q() 出口统一剥离；保留这段兜底是为了兼容不同实现的返回形态。
              var rows = (res && res.values) || [];
              var row = rows[0];
              var n;
              if (row == null) n = 0;
              else if (Array.isArray(row)) n = row[0];
              else if (typeof row === 'object') {
                n = row.n;
                if (n === undefined || n === null) {
                  var ks = Object.keys(row);
                  for (var i = 0; i < ks.length; i++) {
                    var v = row[ks[i]];
                    if (v !== null && v !== undefined && !isNaN(Number(v))) { n = v; break; }
                  }
                  diagDb('i', 'count-keys=' + ks.join('/'));
                }
              } else n = row;
              diagDb('ok', 'count=' + Number(n || 0) + ' ' + (Date.now() - t0) + 'ms');
              return Number(n || 0);
            });
        }).catch(function (e) {
          diagDb('err', 'count-fail ' + (Date.now() - t0) + 'ms :: ' + ((e && e.message) || e));
          throw e;
        });
      },
      remove: function (uuid) {
        return init().then(function () {
          return proxy.run({ database: DB, statement: 'DELETE FROM stations WHERE station_uuid = ?', values: [uuid] }).then(function () { return true; });
        });
      },
      clear: function () {
        return init().then(function () {
          return proxy.run({ database: DB, statement: 'DELETE FROM stations', values: [] }).then(function () { return true; });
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
          var done = false;
          function finish(v) { if (!done) { done = true; resolve(v); } }
          // 以请求级 onsuccess 为准：WKWebView 上事务的 oncomplete 并非在所有情况下触发，
          // 只等 oncomplete 会让读取永久悬挂（表现为首页白屏、导入进度不动）。
          if (out && typeof out === 'object' && 'onsuccess' in out) {
            out.onsuccess = function () { finish(out.result); };
          }
          t.oncomplete = function () { finish(out ? out.result : null); };
          t.onerror = function () { if (!done) { done = true; reject(t.error); } };
          t.onabort = function () { if (!done) { done = true; reject(t.error || new Error('IDB 事务被中断')); } };
        });
      });
    }

    // 投影：只留列表要用的键。IDB 里存的是完整对象，这里省的是后续 map/normalize
    // 与长驻内存（4.7 万条 × 69 字段的 JS 对象很占内存，手机更容易被系统回收）
    function pick(s, cols) {
      var o = {};
      for (var i = 0; i < cols.length; i++) {
        if (s[cols[i]] !== undefined) o[cols[i]] = s[cols[i]];
      }
      o.uuid = s.uuid;
      return o;
    }

    return {
      _kind: 'indexeddb',
      all: function (opts) {
        var cols = (opts && opts.lite) ? LIST_COLS : null;
        return tx('readonly', function (st) { return st.getAll(); }).then(function (r) {
          var rows = r || [];
          return cols ? rows.map(function (s) { return pick(s, cols); }) : rows;
        });
      },
      // 游标分页：advance 直接跳到 offset，只读 limit 条就停（不把整表读进内存）。
      // 顺序 = 主键 uuid 序，与 getAll() 一致，首屏这一页即全量数组的前缀。
      page: function (opts) {
        opts = opts || {};
        var limit = Math.min(Math.max(1, parseInt(opts.limit, 10) || 120), 1000);
        var offset = Math.max(0, parseInt(opts.offset, 10) || 0);
        return open().then(function (db) {
          return new Promise(function (resolve, reject) {
            var out = [];
            var skipped = 0;
            var t = db.transaction(STORE, 'readonly');
            var req = t.objectStore(STORE).openCursor();
            req.onsuccess = function () {
              var cur = req.result;
              if (!cur) return;                // 遍历结束
              if (out.length >= limit) return;  // 收够了：不再 continue，事务自然 complete
              if (skipped < offset) {
                var jump = Math.min(offset - skipped, 100000);
                skipped += jump;
                cur.advance(jump);
                return;
              }
              out.push(pick(cur.value, LIST_COLS));
              cur.continue();
            };
            t.oncomplete = function () { resolve(out); };
            t.onerror = function () { reject(t.error); };
            t.onabort = function () { reject(t.error || new Error('分页读取被中断')); };
          });
        });
      },
      get: function (uuid) {
        return tx('readonly', function (st) { return st.get(uuid); });
      },
      save: function (station) {
        station.uuid = station.uuid || uuidOf(station.url, station.name);
        station.updatedAt = Date.now();
        return tx('readwrite', function (st) { return st.put(station); });
      },
      addMany: function (list, opts) {
        opts = opts || {};
        var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
        var token = opts.token || null;
        var total = (list && list.length) || 0;
        var isCancelled = function () { return !!(token && token.cancelled); };
        var CHUNK = opts.chunkSize || 1000;
        return open().then(function (db) {
          // 1) 一次读出已有 url 集合（只读事务，读完即释放，不长时间占用写锁）
          return new Promise(function (resolve, reject) {
            var t = db.transaction(STORE, 'readonly');
            var req = t.objectStore(STORE).getAll();
            t.oncomplete = function () { resolve(req.result || []); };
            t.onerror = function () { reject(t.error); };
            t.onabort = function () { reject(t.error || new Error('读取本地库被中断')); };
          }).then(function (existing) {
            var have = Object.create(null);
            existing.forEach(function (s) { have[normUrl(s.url)] = 1; });
            // 2) 内存去重（同批内重复也跳过）
            var pending = [], skipped = 0;
            for (var i = 0; i < total; i++) {
              var s = list[i];
              if (!s) { skipped++; continue; }
              var key = normUrl(s.url);
              s.uuid = s.uuid || s.station_uuid || uuidOf(s.url, s.name);
              if (have[key]) { if (!opts.replace) { skipped++; continue; } } else { have[key] = 1; }
              s.updatedAt = Date.now();
              pending.push(s);
            }
            if (onProgress) {
              onProgress({ phase: 'dedupe', processed: skipped, total: total, added: 0, skipped: skipped });
            }
            // 3) 分块写入：每块一个事务，块间让出主线程，进度可感知、可取消
            var added = 0, pos = 0;
            function step() {
              if (isCancelled() || pos >= pending.length) return Promise.resolve();
              var slice = pending.slice(pos, pos + CHUNK);
              return new Promise(function (resolve, reject) {
                var t = db.transaction(STORE, 'readwrite');
                var st = t.objectStore(STORE);
                slice.forEach(function (s) { st.put(s); });
                t.oncomplete = function () { resolve(); };
                t.onerror = function () { reject(t.error); };
                t.onabort = function () { reject(t.error || new Error('写入本地库被中断（可能空间不足）')); };
              }).then(function () {
                added += slice.length;
                pos += slice.length;
                if (onProgress) {
                  onProgress({ phase: 'write', processed: skipped + pos, total: total, added: added, skipped: skipped });
                }
                return new Promise(function (r) { setTimeout(r, 0); }).then(step);
              });
            }
            return step().then(function () {
              return { added: added, skipped: skipped, cancelled: isCancelled() };
            });
          });
        });
      },
      count: function () {
        return tx('readonly', function (st) { return st.count(); }).then(function (n) { return Number(n || 0); });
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
  // 驱动选择：原生端优先 SQLite（大库性能），不可用时降级 IndexedDB。
  var sqliteStore = isNative ? makeSqliteStore() : null;
  var idbStore = null;
  var activeStore = sqliteStore || (idbStore = makeIdbStore());
  var degraded = false;

  // SQLite 初始化失败（插件缺失/bridge 精简）→ 一次性切到 IndexedDB。
  // IndexedDB 在 WKWebView/WebView 里可用，保证导入/读取不因原生插件问题全废。
  function fallbackToIdb(err) {
    if (degraded) return;
    degraded = true;
    try { console.warn('[StationStore] SQLite 不可用，降级 IndexedDB:', err && err.message ? err.message : err); } catch (e) {}
    if (!idbStore) idbStore = makeIdbStore();
    activeStore = idbStore;
    global.StationStore.driver = 'indexeddb-fallback';
  }
  function guard(fnName) {
    return function () {
      var args = arguments;
      var storeAtCall = activeStore;
      var p;
      try { p = storeAtCall[fnName].apply(storeAtCall, args); }
      catch (e) { fallbackToIdb(e); return guard(fnName).apply(null, args); }
      if (!p || typeof p.catch !== 'function') return p;
      return p.catch(function (err) {
        if (storeAtCall._kind === 'sqlite' && !degraded) {
          fallbackToIdb(err);
          return guard(fnName).apply(null, args); // 用 IndexedDB 重试原操作
        }
        throw err;
      });
    };
  }
  global.StationStore = {
    uuidOf: uuidOf,
    normUrl: normUrl,
    driver: activeStore._kind,
    LIST_COLS: LIST_COLS.slice(),
    all: guard('all'),
    page: guard('page'),
    get: guard('get'),
    count: guard('count'),
    save: guard('save'),
    addMany: guard('addMany'),
    remove: guard('remove'),
    clear: guard('clear'),
  };
})(window);

