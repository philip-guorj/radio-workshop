/**
 * rw-hot-auto.js — 自动热更（Android 官网直装版）
 *
 * 职责边界：
 *   只处理「Web 资源热更」（zip 覆盖 www），不处理 APK 版本升级。
 *   APK 升级牵涉安装权限与用户确认，仍由「我的 → 版本更新」手动触发。
 *
 * 流程：
 *   启动 → 页面可用后发心跳（告诉原生「这版内容能跑起来」）
 *        → 延迟若干秒静默检查 app-version.json
 *        → 若有热更包且未应用过 → 后台下载 → 验签解压 → 提示重启
 *
 * 为什么必须发心跳：原生侧以「连续 3 次启动未心跳」判定坏包并回滚到内置
 * assets。心跳是本模块对原生回滚机制的必要配合，缺了它会导致正常包也被回滚。
 *
 * 节流：
 *   - 已应用版本 ≥ 服务器版本 → 不再下载（用原生 getActiveVersion 判定）
 *   - 同一 versionCode 失败 3 次 → 本次安装生命周期内不再尝试
 *   - 每次启动最多触发一次下载
 */
(function () {
  'use strict';

  var LS_TRIED = 'rw_hot_tried';        // { code: number, fails: number, ts: number }
  var MAX_FAILS = 3;
  var CHECK_DELAY_MS = 8000;            // 首屏稳定后再查，避免与启动渲染抢资源
  var HEARTBEAT_DELAY_MS = 1200;

  function rp() { return window.RadioPlayer; }

  /** 诊断输出：release 包无法 attach WebView 调试，故优先写原生 logcat */
  function diag(msg) {
    try { if (rp() && typeof rp().log === 'function') rp().log('hot-auto', msg); } catch (e) {}
    try { console.log('[rw-hot] ' + msg); } catch (e) {}
  }

  function hasHotBridge() {
    var p = rp();
    return !!(p && typeof p.downloadUpdate === 'function');
  }

  function T(key, fb) {
    try {
      var v = window.t ? window.t(key) : null;
      return (v && v !== key) ? v : fb;
    } catch (e) { return fb; }
  }

  // ─────────────── 心跳 ───────────────

  var heartSent = false;
  function sendHeartbeat() {
    if (heartSent) return;
    if (!rp() || typeof rp().heartbeat !== 'function') { diag('heartbeat: bridge missing'); return; }
    // 必须有可视内容才算「启动成功」：空 body 说明包本身残破，不应清零回滚计数
    try {
      if (!document.body || document.body.children.length === 0) return;
    } catch (e) { return; }
    heartSent = true;
    try { rp().heartbeat(); diag('heartbeat sent'); } catch (e) { /* 旧版 APK 无此方法 */ }
  }

  function scheduleHeartbeat() {
    function go() { setTimeout(sendHeartbeat, HEARTBEAT_DELAY_MS); }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', go, { once: true });
    } else {
      go();
    }
    // 兜底：某些 WebView 场景 DOMContentLoaded 已过但桥注入稍晚
    setTimeout(sendHeartbeat, HEARTBEAT_DELAY_MS + 2500);
    try { window.addEventListener('load', go, { once: true }); } catch (e) {}
  }

  // ─────────────── 提示条 ───────────────

  var tipEl = null;
  function tip(msg, opts) {
    opts = opts || {};
    try {
      if (!tipEl) {
        tipEl = document.createElement('div');
        tipEl.id = 'rwHotTip';
        tipEl.setAttribute('role', 'status');
        tipEl.style.cssText = [
          'position:fixed', 'left:10px', 'right:10px',
          'bottom:calc(env(safe-area-inset-bottom, 0px) + 72px)',
          'z-index:9997', 'display:flex', 'align-items:center', 'gap:10px',
          'padding:10px 14px', 'border-radius:12px',
          'background:#1f2937', 'color:#f8fafc',
          'font-size:13px', 'line-height:1.45',
          'box-shadow:0 6px 20px rgba(0,0,0,.28)',
          'transition:opacity .25s ease', 'opacity:0'
        ].join(';');
        document.body.appendChild(tipEl);
        requestAnimationFrame(function () { if (tipEl) tipEl.style.opacity = '1'; });
      }
      tipEl.innerHTML = '';
      var span = document.createElement('span');
      span.style.cssText = 'flex:1;min-width:0;';
      span.textContent = msg;
      tipEl.appendChild(span);

      if (opts.actionText && opts.onAction) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = opts.actionText;
        btn.style.cssText = 'flex:none;padding:6px 12px;border:none;border-radius:8px;' +
          'background:#b0472f;color:#fff;font-size:12px;font-weight:600;cursor:pointer;';
        btn.onclick = opts.onAction;
        tipEl.appendChild(btn);
      }
      if (opts.closeable) {
        var x = document.createElement('button');
        x.type = 'button';
        x.textContent = '✕';
        x.setAttribute('aria-label', T('close', '关闭'));
        x.style.cssText = 'flex:none;border:none;background:none;color:#94a3b8;font-size:15px;cursor:pointer;padding:2px 4px;';
        x.onclick = hideTip;
        tipEl.appendChild(x);
      }
      tipEl.style.display = 'flex';
      if (opts.autoHideMs) setTimeout(hideTip, opts.autoHideMs);
    } catch (e) { /* UI 失败不影响主流程 */ }
  }

  function hideTip() {
    try {
      if (!tipEl) return;
      tipEl.style.opacity = '0';
      var el = tipEl;
      tipEl = null;
      setTimeout(function () { if (el && el.parentNode) el.parentNode.removeChild(el); }, 260);
    } catch (e) {}
  }

  // ─────────────── 进度 / 状态回调（与站内既有处理器链式共存）──

  function installCallbacks() {
    var prevProgress = window._onHotUpdateProgress;
    window._onHotUpdateProgress = function (pct, loadedKB, totalKB) {
      try { if (typeof prevProgress === 'function') prevProgress(pct, loadedKB, totalKB); } catch (e) {}
      var p = (typeof pct === 'number' && pct >= 0) ? pct + '%' : '';
      var size = totalKB > 0
        ? ' (' + (loadedKB >= 1024 ? (loadedKB / 1024).toFixed(1) + ' MB' : loadedKB + ' KB') +
          '/' + (totalKB >= 1024 ? (totalKB / 1024).toFixed(1) + ' MB' : totalKB + ' KB') + ')'
        : '';
      tip(T('hotDlProgress', '正在后台下载更新') + ' ' + p + size, { closeable: true });
    };

    var prevState = window._onHotUpdateState;
    window._onHotUpdateState = function (state, detail) {
      try { if (typeof prevState === 'function') prevState(state, detail); } catch (e) {}
      if (state === 'unzip') {
        tip(T('hotUnzipping', '正在校验并安装更新…'), { closeable: true });
      } else if (state === 'done') {
        clearTried();
        tip(T('hotReady', '新版本已就绪，重启后生效'), {
          actionText: T('hotRestartNow', '立即重启'),
          onAction: restartApp,
          closeable: true
        });
      } else if (state === 'error') {
        markFail();
        hideTip();   // 失败静默，不打扰；下次启动再试
        try { console.warn('[rw-hot] 热更失败:', detail); } catch (e) {}
      }
    };
  }

  function restartApp() {
    try {
      if (rp() && typeof rp().restartApp === 'function') { rp().restartApp(); return; }
    } catch (e) {}
    // 无重启能力（旧 APK / 浏览器）：提示用户手动重开
    tip(T('hotRestartManual', '请退出并重新打开 App 以完成更新'), { closeable: true, autoHideMs: 6000 });
  }

  // ─────────────── 节流记录 ───────────────

  function readTried() {
    try { return JSON.parse(localStorage.getItem(LS_TRIED) || 'null') || {}; } catch (e) { return {}; }
  }
  function writeTried(o) {
    try { localStorage.setItem(LS_TRIED, JSON.stringify(o)); } catch (e) {}
  }
  function markFail() {
    var o = readTried();
    o.fails = (o.fails || 0) + 1;
    o.ts = Date.now();
    writeTried(o);
  }
  function markStart(code) {
    var o = readTried();
    o.code = code;
    o.ts = Date.now();
    writeTried(o);
  }
  function clearTried() {
    try { localStorage.removeItem(LS_TRIED); } catch (e) {}
  }
  function canTry(code) {
    var o = readTried();
    // 换了新版本号就重新给机会
    if (o.code !== code) return true;
    if ((o.fails || 0) >= MAX_FAILS) return false;
    return true;
  }

  // ─────────────── 自动检查 ───────────────

  var inFlight = false;

  function autoCheck() {
    if (inFlight) return;
    if (!hasHotBridge()) { diag('skip: no bridge'); return; }   // 浏览器 / iOS / 旧 APK：不参与
    if (typeof window.checkForAppUpdate !== 'function') { diag('skip: no checkForAppUpdate'); return; }
    if (typeof window.resolveAppUpdate !== 'function') { diag('skip: no resolveAppUpdate'); return; }

    inFlight = true;
    // 打印判定所依赖的全部输入：needHot 的每个前提都要能看到实际值，
    // 否则「up to date」无法区分是网络、版本号、meta 还是 zipUrl 的问题
    try {
      var metaEl = document.querySelector('meta[name="app-version-code"]');
      var nat = (typeof window.getNativeAppVersionCode === 'function') ? window.getNativeAppVersionCode() : 'n/a';
      var act = (rp() && typeof rp().getActiveVersion === 'function') ? rp().getActiveVersion() : 'n/a';
      diag('inputs: native=' + nat + ' meta=' + (metaEl ? metaEl.content : '?') + ' activeHot=' + act);
    } catch (e) {}
    diag('checking…');
    window.checkForAppUpdate().then(function (res) {
      inFlight = false;
      if (!res) { diag('result: null'); return; }
      if (res.error) {
        diag('result: network error');
        // 单独再探一次，把真实异常打出来（checkForAppUpdate 内部吞掉了细节）
        try {
          var h = (typeof window.getUpdateHost === 'function') ? window.getUpdateHost() : '';
          var u = h + '/app-version.json';
          diag('probe url=' + u);
          fetch(u, { cache: 'no-store' }).then(function (r) {
            diag('probe status=' + r.status + ' type=' + r.type);
          }).catch(function (e) {
            diag('probe err=' + (e && e.message ? e.message : e));
          });
        } catch (e2) { diag('probe throw=' + (e2 && e2.message)); }
        return;
      }
      if (!res.hasUpdate) { diag('result: up to date'); return; }
      if (!res.data) { diag('result: hasUpdate without data'); return; }

      var data = res.data;
      var upd = window.resolveAppUpdate(data);
      diag('resolve: needApk=' + (upd && upd.needApk) + ' needHot=' + (upd && upd.needHot) +
           ' server=' + (upd && upd.serverCode) + ' native=' + (upd && upd.nativeCode) +
           ' meta=' + (upd && upd.metaCode) + ' zipUrl=' + (data.zipUrl || '-'));
      if (!upd || !upd.needHot || !data.zipUrl) return;  // 仅热更；APK 升级留给用户手动

      var code = parseInt(data.versionCode, 10) || 0;
      if (code <= 0) return;

      // 已应用同版或更高版 → 无需下载（原生侧也能防降级，这里提前省一次网络请求）
      try {
        if (rp() && typeof rp().getActiveVersion === 'function') {
          if ((parseInt(rp().getActiveVersion(), 10) || 0) >= code) return;
        }
      } catch (e) {}

      if (!canTry(code)) {
        try { console.warn('[rw-hot] 该版本已连续失败 ' + MAX_FAILS + ' 次，本次跳过'); } catch (e) {}
        return;
      }

      markStart(code);
      var host = (typeof window.getUpdateHost === 'function') ? window.getUpdateHost() : '';
      var url = host + data.zipUrl;
      diag('downloading code=' + code + ' url=' + url);
      tip(T('hotDlStarting', '正在后台下载更新…'), { closeable: true });
      try {
        rp().downloadUpdate(url, code, data.versionName || '');
      } catch (e) {
        markFail();
        hideTip();
      }
    }).catch(function () { inFlight = false; });
  }

  // ─────────────── 启动 ───────────────

  function boot() {
    installCallbacks();
    scheduleHeartbeat();
    // 首屏稳定后再查，低端机也不至于和首屏渲染抢带宽
    setTimeout(autoCheck, CHECK_DELAY_MS);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  // 暴露给调试 / 手动触发
  window.rwHotAuto = {
    check: autoCheck,
    heartbeat: sendHeartbeat,
    status: function () {
      try { return rp() && rp().getStatus ? rp().getStatus() : null; } catch (e) { return null; }
    },
    rollback: function () {
      try { if (rp() && rp().rollback) rp().rollback(); } catch (e) {}
    }
  };
})();
