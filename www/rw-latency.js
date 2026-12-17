/**
 * rw-latency.js — 本地电台延迟测量与回填
 *
 * 目标：让卡片圆点的颜色真正反映「这个台在我这儿有多快」。
 * 现状（2026-12-08 之前）：本地库电台由 M3U/JSON 导入，只有 name/url/country/tags 等字段，
 *   delay_ms 恒 0、lastcheckok 恒 0、lastchecktime 为空 → 圆点永远灰。
 *   原 BR 版靠后端返回实测数据，本地化后该链路被摘除且未补，reportPlayback 是空桩。
 *
 * 本模块补上缺失的测量与回填：
 *   1) 测量：fetch(no-cors) + Range: bytes=0-1，只等响应头到达就计时并立即 abort。
 *      不读 body，因此无需目标站返回 CORS 头（ICECast/Shoutcast 基本都没有）。
 *      量到的是 TTFB 级耗时，用作延迟代理指标。
 *   2) 写回：getByUuid 取全记录 → 合并 delay_ms/lastcheckok/lastchecktime → save。
 *      用全记录而不是投影行，因为 IndexedDB 驱动是整条 put，传投影会丢其余列。
 *   3) 渐进：后台按并发 4 分批扫全库，24h 内已测的跳过；页面隐藏时暂停，回前台续跑。
 *   4) 通知：批量去抖后派发 rw:latency-updated，UI 侧重算 p33/p66 并就地刷新圆点。
 *
 * 安全阀（重要）：
 *   - 「未测」绝不等于「离线」。isOffline 要求 lastchecktime 非空且新鲜且 lastcheckok=0，
 *     因此从未测过的台不会被隐藏，避免用户导入后电台凭空消失。
 *   - 失败也是数据：记 lastchecktime，24h 内不再重测，避免对死链反复发请求。
 *   - 只标记不删除：隐藏是渲染层过滤，库里记录完整保留，下轮测通即自动恢复显示。
 */
(function (global) {
  'use strict';

  var CONCURRENCY = 4;          // 同时进行的探测数
  var TIMEOUT_MS = 4000;        // 单台超时
  var FRESH_MS = 24 * 3600 * 1000;  // 已测数据有效期：24h 内不重测
  var BATCH_NOTIFY_MS = 2500;   // 通知去抖
  var IDLE_STEP_MS = 60;        // 每批之间让出主线程
  // 单次启动的探测上限：全库数万台，按并发 4 连续扫会长时间占网耗电。
  // 采取「跨启动渐进」：每次启动最多测这么多，下次启动自动接着测（已测的 24h 内跳过）。
  // 想一次扫完可调大，或调用 RWLatency.start({ limit: 0 }) 表示不限。
  var SESSION_LIMIT = 1500;

  var running = false;
  var paused = false;
  var _pending = [];            // 待写回的测量结果
  var _notifyTimer = null;
  var _stats = { scanned: 0, ok: 0, fail: 0, skipped: 0, running: false };

  function nowMs() { return Date.now(); }

  // ── 单台探测 ────────────────────────────────────────────────
  function probeOnce(url) {
    return new Promise(function (resolve) {
      var t0 = (global.performance && performance.now) ? performance.now() : nowMs();
      var ctrl = null;
      var timer = null;
      var done = false;
      function finish(ok) {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        var ms = Math.round(((global.performance && performance.now) ? performance.now() : nowMs()) - t0);
        // 失败时 ms 是「失败耗时」，无意义，归 0
        resolve({ ok: ok, ms: ok ? ms : 0 });
      }
      try { ctrl = new AbortController(); } catch (e) { ctrl = null; }
      timer = setTimeout(function () {
        try { if (ctrl) ctrl.abort(); } catch (e) {}
        finish(false);
      }, TIMEOUT_MS);

      var opts = {
        method: 'GET',
        mode: 'no-cors',       // 关键：不要求目标站有 CORS 头
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'follow'
      };
      // Range 属 CORS 安全列表头，no-cors 下允许；只取 1 字节，避免真的拉流
      try { opts.headers = { Range: 'bytes=0-1' }; } catch (e) {}
      if (ctrl) opts.signal = ctrl.signal;

      fetch(url, opts)
        .then(function () { finish(true); })
        .catch(function () { finish(false); });
    });
  }

  function isValidUrl(u) {
    return typeof u === 'string' && /^https?:\/\//i.test(u.trim());
  }

  // 带一次确认重试的探测：失败不影响用户（只是晚 600ms 上色），
  // 但能显著降低「瞬时抖动 → 电台被判离线 → 从列表消失 24h」的误杀率。
  // 产品决定是"离线电台直接下线"，因此判定必须保守。
  function probeWithRetry(url) {
    return probeOnce(url).then(function (r) {
      if (r.ok) return r;
      return new Promise(function (res) { setTimeout(res, 600); })
        .then(function () { return probeOnce(url); })
        .then(function (r2) {
          // 二次成功则采用二次结果；仍失败才判离线
          return r2.ok ? r2 : { ok: false, ms: 0 };
        });
    });
  }

  // 该记录是否已测且新鲜（24h 内）
  function isFresh(s) {
    if (!s || !s.lastchecktime) return false;
    var t = Date.parse(s.lastchecktime);
    if (isNaN(t)) return false;
    return (nowMs() - t) < FRESH_MS;
  }

  // 离线判定：必须「测过 + 新鲜 + 失败」三者同时成立。
  // 未测（lastchecktime 空）→ 永不判离线，避免导入后电台被误隐藏。
  function isOffline(s) {
    if (!s) return false;
    if (!isFresh(s)) return false;
    var ok = s.lastcheckok;
    return !(ok === true || ok === 1 || ok === '1');
  }

  // 本地时间戳（与 station-renderer 的 `lastchecktime + 'Z'` 解析口径一致：UTC 无时区后缀）
  function utcStamp() {
    return new Date(nowMs()).toISOString().replace(/\.\d+Z$/, 'Z');
  }

  // ── 写回（串行，避免并发写库）────────────────────────────────
  var _writeChain = Promise.resolve();
  function enqueueWrite(row, ok, ms) {
    _pending.push({ row: row, ok: ok, ms: ms });
    _writeChain = _writeChain.then(function () {
      var item = _pending.shift();
      while (item) {
        writeOne(item.row, item.ok, item.ms);
        item = _pending.shift();
      }
    }).catch(function () {});
    return _writeChain;
  }

  function writeOne(row, ok, ms) {
    var DB = global.LocalDB;
    if (!DB || typeof DB.getByUuid !== 'function') return;
    var uuid = row.station_uuid || row.stationuuid || row.uuid;
    if (!uuid) return;
    var stamp = utcStamp();
    DB.getByUuid(uuid).then(function (full) {
      var rec = full || {};
      // 兜底：全记录取不到时至少保住关键标识，防止把 name/url 写成默认值
      if (!rec.station_uuid) rec.station_uuid = uuid;
      if (!rec.name) rec.name = row.name || '未命名';
      if (!rec.url) rec.url = row.url || '';
      if (!rec.url_resolved) rec.url_resolved = row.url_resolved || rec.url;
      rec.delay_ms = ok ? ms : 0;
      rec.lastcheckok = ok ? 1 : 0;
      rec.lastchecktime = stamp;
      rec.lastcheckoktime = ok ? stamp : (rec.lastcheckoktime || '');
      var S = global.StationStore;
      if (S && typeof S.save === 'function') S.save(rec).catch(function () {});
      // 同步内存缓存行，UI 无需回库即可看到新值
      row.delay_ms = rec.delay_ms;
      row.lastcheckok = rec.lastcheckok;
      row.lastchecktime = rec.lastchecktime;
    }).catch(function () {});
  }

  // ── 分位数重算（renderer 读 window.delayStats 的同一对象）────
  function recalcStats(rows) {
    var vals = [];
    (rows || []).forEach(function (s) {
      var v = Number(s && s.delay_ms);
      if (v > 0) vals.push(v);
    });
    if (vals.length < 10) return;      // 样本太少：沿用现有默认 300/800
    vals.sort(function (a, b) { return a - b; });
    var L = vals.length;
    var ds = global.delayStats || (global.delayStats = {});
    ds.p33 = vals[Math.round(L * 0.33)];
    ds.p66 = vals[Math.round(L * 0.66)];
    ds.count = L;
    ds.mean = vals.reduce(function (a, b) { return a + b; }, 0) / L;
  }

  function notify(force) {
    if (_notifyTimer && !force) return;
    _notifyTimer = setTimeout(function () {
      _notifyTimer = null;
      try {
        document.dispatchEvent(new CustomEvent('rw:latency-updated', { detail: { stats: _stats } }));
      } catch (e) {}
    }, force ? 0 : BATCH_NOTIFY_MS);
  }

  // ── 主循环：后台渐进扫全库 ───────────────────────────────────
  function start(opts) {
    opts = opts || {};
    if (running) return Promise.resolve(_stats);
    var DB = global.LocalDB;
    if (!DB || typeof DB.getAll !== 'function') return Promise.resolve(_stats);

    var limit = (typeof opts.limit === 'number') ? opts.limit : SESSION_LIMIT;

    running = true;
    _stats.running = true;

    return DB.getAll().then(function (rows) {
      var all = rows || [];
      // 待测队列：有 url、且 24h 内未测过
      var queue = all.filter(function (s) {
        if (!s) return false;
        if (!isValidUrl(s.url || s.url_resolved)) return false;
        return !isFresh(s);
      });
      _stats.skipped = all.length - queue.length;
      _stats.queued = queue.length;
      _stats.limit = limit;
      if (limit > 0 && queue.length > limit) queue = queue.slice(0, limit);
      _stats.scanned = 0; _stats.ok = 0; _stats.fail = 0;

      var cursor = 0;
      function nextBatch() {
        if (!running) return Promise.resolve();
        if (paused) {
          // 页面隐藏：稍后再试，不消耗请求
          return new Promise(function (r) { setTimeout(r, 1000); }).then(nextBatch);
        }
        if (cursor >= queue.length) {
          running = false; _stats.running = false;
          recalcStats(all);
          notify(true);
          return Promise.resolve();
        }
        var slice = queue.slice(cursor, cursor + CONCURRENCY);
        cursor += slice.length;
        return Promise.all(slice.map(function (s) {
          return probeWithRetry(s.url || s.url_resolved).then(function (r) {
            _stats.scanned++;
            if (r.ok) _stats.ok++; else _stats.fail++;
            enqueueWrite(s, r.ok, r.ms);
          });
        })).then(function () {
          if (_stats.scanned % 20 === 0) {
            recalcStats(all);
            notify(false);
          }
          return new Promise(function (r) { setTimeout(r, IDLE_STEP_MS); });
        }).then(nextBatch);
      }
      return nextBatch();
    }).catch(function (e) {
      running = false; _stats.running = false;
      return _stats;
    });
  }

  function stop() { running = false; _stats.running = false; }

  // 页面隐藏 → 暂停；回前台 → 续跑
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', function () {
      paused = !!document.hidden;
    });
  }

  // ── 自动启动 ─────────────────────────────────────────────
  // 不在首屏抢带宽：等 12s（让首屏渲染/首播优先）后再起。
  // 库变化（导入/清空）后 5s 再起，留出导入写库与首屏渲染的窗口。
  // `?noLatencyAuto=1` 可关闭自动启动（自动化测试/排障用），手动调 RWLatency.start() 不受影响。
  var AUTO_OFF = false;
  try { AUTO_OFF = /[?&]noLatencyAuto=1/.test(String(location.search || '')); } catch (e) {}

  function autostart() {
    if (AUTO_OFF) return;
    setTimeout(function () {
      var n = (global.stations && global.stations.length) || 0;
      if (n > 0) start();
    }, 12000);
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', autostart);
    } else {
      setTimeout(autostart, 0);
    }
    document.addEventListener('rw:library-changed', function () {
      if (AUTO_OFF) return;
      setTimeout(function () { start(); }, 5000);
    });
  }

  // ── UI：圆点就地刷新 ─────────────────────────────────────────
  // 不用整页重渲染（会丢滚动位置、且全库重排很贵），只改已渲染节点的颜色类。
  function dotClassFor(s) {
    var ds = global.delayStats || { p33: 300, p66: 800 };
    var ms = Number(s && s.delay_ms) || 0;
    if (!s) return 'dot-gray';
    var fresh = false;
    if (s.lastchecktime) {
      var t = Date.parse(s.lastchecktime);
      fresh = !isNaN(t) && (nowMs() - t) < 36 * 3600 * 1000;
    }
    var ok = s.lastcheckok;
    var online = fresh && (ok === true || ok === 1 || ok === '1');
    if (!online) return 'dot-gray';
    // 闭区间分档：分位数取自样本本身，双峰分布下 p33 可能恰等于某簇的值，
    // 用严格 < 会把该簇全部挤出绿色（实测 12 台 3ms 全被判成橙）。
    if (ms > 0 && ms <= ds.p33) return 'dot-green';
    if (ms > ds.p33 && ms <= ds.p66) return 'dot-orange';
    if (ms > 0) return 'dot-red';
    return 'dot-gray';
  }

  function refreshDots() {
    if (typeof document === 'undefined') return;
    var rows = global.stations || [];

    // 1) 行卡：id 形如 station-item-<idx>，idx 即 window.stations 下标
    var items = document.querySelectorAll('.station-item[id^="station-item-"]');
    for (var i = 0; i < items.length; i++) {
      var el = items[i];
      var idx = parseInt(String(el.id).slice('station-item-'.length), 10);
      var s = rows[idx];
      if (!s) continue;
      // 新测出「离线」的：直接从视图中摘掉（库里记录仍在，下轮测通会自动回到列表）
      if (isOffline(s)) { el.remove(); continue; }
      var dot = el.querySelector('.station-dot');
      if (dot) dot.className = 'station-dot ' + dotClassFor(s);
    }

    // 2) 探索/搜索结果方卡：无下标，按 data-url 对回 stations
    var byUrl = null;
    var cards = document.querySelectorAll('.category-card[data-url]');
    if (cards.length) {
      byUrl = Object.create(null);
      rows.forEach(function (r) {
        if (!r) return;
        if (r.url) byUrl[r.url] = r;
        if (r.url_resolved) byUrl[r.url_resolved] = r;
      });
    }
    for (var j = 0; cards && j < cards.length; j++) {
      var c = cards[j];
      var st = byUrl[c.getAttribute('data-url')];
      if (!st) continue;
      if (isOffline(st)) { c.remove(); continue; }
      var cdot = c.querySelector('.category-card-dot');
      if (cdot) {
        var cls = dotClassFor(st);
        var map = { 'dot-green': 'delay-good', 'dot-orange': 'delay-warn', 'dot-red': 'delay-bad', 'dot-gray': 'delay-unknown' };
        cdot.className = 'category-card-dot ' + (map[cls] || 'delay-unknown');
      }
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('rw:latency-updated', function () {
      try {
        if (global.stations) recalcStats(global.stations);
        refreshDots();
      } catch (e) {}
    });
  }

  global.RWLatency = {
    start: start,
    stop: stop,
    probeOnce: probeOnce,
    probeWithRetry: probeWithRetry,
    isFresh: isFresh,
    isOffline: isOffline,
    recalcStats: recalcStats,
    refreshDots: refreshDots,
    dotClassFor: dotClassFor,
    stats: function () { return _stats; },
    // 仅供测试：直接写入一条测量结果
    _writeOne: writeOne
  };
})(window);
