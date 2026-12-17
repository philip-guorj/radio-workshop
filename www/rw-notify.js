/**
 * 电台工坊 · 站 → App 更新消息（拉取式，零推送证书）
 *
 * 背景：包内容每日在服务器重建，但 M3U 解析器会丢弃文件级注释，包文件本身
 * 无法把 packId 带回 App，因此 App 不能自动推断「你买了哪些包」。必须由买家
 * 用订单号显式绑定一次（商店页深链 / 「我的」页手动输入）。
 *
 * 数据流：
 *   bind(orderId)  → POST /api/app/bind → 换取长期凭证 notifyToken（存 localStorage）
 *   check()        → GET  /api/app/notices?nt=… → 各包当前版本 + 是否较上次确认有更新
 *   update(pack)   → 下载最新 JSON → 以 replace 模式入库（同 station_uuid 覆盖）
 *
 * 安全：notifyToken 为 40 hex 随机串，仅订单持有人持有；订单号仅用于一次性兑换。
 */
(function () {
  'use strict';

  var API = 'https://radioworkshop.ccbreeze.cloud';
  var KEY = 'rw_notify_binding';
  var KEY_CACHE = 'rw_notify_cache';

  function $(id) { return document.getElementById(id); }

  /**
   * 取本地化文案。优先用 i18n 词典（window.t），
   * 词典缺失时回退到内置英文/中文表，避免英文界面出现中文。
   * 占位符 {n} 由调用方替换。
   */
  function NT(key, fbZh, fbEn) {
    var lang = 'zh';
    try { if (window.getLanguage) lang = window.getLanguage() || 'zh'; } catch (e) {}
    if (window.t) {
      try {
        var v = window.t(key);
        if (v && v !== key) return v;
      } catch (e2) {}
    }
    return lang === 'en' ? (fbEn != null ? fbEn : fbZh) : fbZh;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtDate(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }
  function errText(code) {
    var map = {
      order_not_found: ['没有查到这个订单号，请核对后重试。', 'Order number not found. Please check and try again.'],
      order_not_paid: ['该订单尚未完成付款，付款后即可绑定。', 'This order is not paid yet. Bind it after payment.'],
      order_no_optin: ['该订单在结账时未开启更新通知。', 'Update notices were not enabled at checkout for this order.'],
      missing_order: ['请输入订单号。', 'Please enter an order number.'],
      missing_token: ['订阅凭证缺失，请重新绑定。', 'Subscription credential missing. Please bind again.'],
      invalid_token: ['订阅已失效，请重新绑定订单号。', 'Subscription expired. Please bind your order number again.']
    };
    var keys = {
      order_not_found: 'ntErrOrderNotFound', order_not_paid: 'ntErrOrderNotPaid',
      order_no_optin: 'ntErrOrderNoOptin', missing_order: 'ntErrMissingOrder',
      missing_token: 'ntErrMissingToken', invalid_token: 'ntErrInvalidToken'
    };
    if (map[code]) return NT(keys[code], map[code][0], map[code][1]);
    var prefix = NT('ntErrGeneric', '操作失败：', 'Request failed: ');
    var detail = code || NT('ntErrNetwork', '网络异常', 'network error');
    return prefix + detail;
  }

  // 结账时未授权：需买家在此二次明确同意后才开通（合规要求「同意须主动作出」）
  function optIn(orderId) {
    var id = String(orderId || '').trim();
    if (!id) return Promise.reject(new Error(errText('missing_order')));
    return fetch(API + '/api/app/optin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: id, consent: true })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok) throw new Error(errText(j && j.error));
      setBinding({ orderId: j.orderId, notifyToken: j.notifyToken, boundAt: Date.now() });
      return j;
    });
  }

  // ── 绑定态 ──
  function getBinding() {
    try {
      var v = JSON.parse(localStorage.getItem(KEY) || 'null');
      return (v && v.notifyToken) ? v : null;
    } catch (e) { return null; }
  }
  function setBinding(b) {
    try { localStorage.setItem(KEY, JSON.stringify(b)); } catch (e) {}
  }
  function clearBinding() {
    try { localStorage.removeItem(KEY); localStorage.removeItem(KEY_CACHE); } catch (e) {}
  }
  function getCache() {
    try { return JSON.parse(localStorage.getItem(KEY_CACHE) || 'null'); } catch (e) { return null; }
  }
  function setCache(data) {
    try { localStorage.setItem(KEY_CACHE, JSON.stringify({ at: Date.now(), data: data })); } catch (e) {}
  }

  // ── 网络 ──
  function bind(orderId) {
    var id = String(orderId || '').trim();
    if (!id) return Promise.reject(new Error(errText('missing_order')));
    return fetch(API + '/api/app/bind', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: id })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok) {
        var e = new Error(errText(j && j.error));
        e.code = j && j.error; e.canOptIn = !!(j && j.canOptIn);
        throw e;
      }
      setBinding({ orderId: j.orderId, notifyToken: j.notifyToken, boundAt: Date.now() });
      return j;
    });
  }

  function pull(ack) {
    var b = getBinding();
    if (!b) return Promise.reject(new Error(errText('missing_token')));
    var url = API + '/api/app/notices?nt=' + encodeURIComponent(b.notifyToken) + (ack ? '&ack=1' : '');
    return fetch(url).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok) {
        if (j && j.error === 'invalid_token') clearBinding();
        throw new Error(errText(j && j.error));
      }
      setCache(j);
      return j;
    });
  }

  // ── 渲染 ──
  function renderCard(j) {
    var box = $('rwNotifyBody');
    if (!box) return;
    var b = getBinding();
    if (!b) {
      box.innerHTML =
        '<div style="font-size:12px;color:var(--gray-500);margin-bottom:8px">' +
        esc(NT('ntBindHint', '用订单号绑定一次，之后打开 App 就能看到包更新。',
          'Bind once with your order number; pack updates will appear here.')) + '</div>' +
        '<input id="rwNotifyOrder" type="text" inputmode="text" autocomplete="off" placeholder="' +
        esc(NT('ntOrderPlaceholder', 'RW… 订单号', 'RW… order number')) + '" ' +
        'style="width:100%;padding:9px 11px;margin-bottom:8px;border:1px solid var(--gray-300,#d1d5db);' +
        'border-radius:9px;font-size:14px;box-sizing:border-box">' +
        '<button type="button" id="rwNotifyBindBtn" style="width:100%;padding:10px;background:#b0472f;color:#fff;' +
        'border:none;border-radius:9px;font-size:14px;font-weight:600">' +
        esc(NT('ntBindBtn', '绑定订单', 'Bind order')) + '</button>' +
        '<div id="rwNotifyMsg" style="font-size:12px;color:var(--gray-500);margin-top:8px"></div>';
      var btn = $('rwNotifyBindBtn');
      var input = $('rwNotifyOrder');
      if (btn) btn.onclick = function () {
        btn.disabled = true;
        var msg = $('rwNotifyMsg');
        if (msg) msg.textContent = NT('ntBinding', '正在绑定…', 'Binding…');
        bind(input && input.value).then(function () {
          if (msg) msg.textContent = NT('ntBindOk', '绑定成功，正在检查更新…', 'Bound. Checking for updates…');
          return check(true);
        }).catch(function (e) {
          btn.disabled = false;
          if (e && e.code === 'order_no_optin') { renderOptInPrompt(input && input.value, e.message); return; }
          if (msg) msg.textContent = (e && e.message) ? e.message : NT('ntBindFail', '绑定失败', 'Binding failed');
        });
      };
      if (input) input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && btn) btn.click();
      });
      return;
    }

    // 已绑定：显示各包版本
    var packs = (j && j.packs) || [];
    var total = (j && j.changedCount) || 0;
    var head = '<div style="font-size:12px;color:var(--gray-500);margin-bottom:8px">' +
      esc(NT('ntOrderPrefix', '订单', 'Order')) + ' <b>' + esc(b.orderId) + '</b>' +
      (j && j.snapshot ? ' · ' + esc(NT('ntSnapshot', '快照', 'snapshot')) + ' ' + esc(j.snapshot) : '') + '</div>';
    var tip = total > 0
      ? '<div style="font-size:13px;color:#b0472f;font-weight:600;margin-bottom:8px">🔔 ' +
        esc(NT('ntNewPacks', '{n} 个包有新版本', '{n} pack(s) have new versions').replace('{n}', total)) + '</div>'
      : '<div style="font-size:12px;color:var(--gray-500);margin-bottom:8px">' +
        esc(NT('ntUpToDate', '已是最新版本', 'Up to date')) + '</div>';

    var rows = packs.map(function (p) {
      return '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;' +
        'padding:8px 0;border-top:1px solid var(--gray-200,#e5e7eb)">' +
        '<div style="min-width:0;flex:1">' +
        '<div style="font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
        esc(p.title || p.packId) + (p.is_new ? ' <span style="color:#b0472f;font-size:11px">NEW</span>' : '') + '</div>' +
        '<div style="font-size:11px;color:var(--gray-500)">' +
        esc(NT('ntUpdatedAt', '更新于', 'Updated')) + ' ' + fmtDate(p.updated_at) +
        (p.count != null ? ' · ' + Number(p.count).toLocaleString('en-US') + ' ' +
          esc(NT('ntStations', '台', 'stations')) : '') + '</div>' +
        '</div>' +
        '<button type="button" data-pack="' + esc(p.packId) + '" data-url="' + esc(p.url) + '" ' +
        'data-title="' + esc(p.title || p.packId) + '" class="rw-notify-upd" ' +
        'style="flex:none;padding:7px 11px;background:' + (p.is_new ? '#b0472f' : 'transparent') + ';' +
        'color:' + (p.is_new ? '#fff' : 'var(--gray-600,#64748b)') + ';border:1px solid ' +
        (p.is_new ? '#b0472f' : 'var(--gray-300,#d1d5db)') + ';border-radius:8px;font-size:12px;font-weight:600">' +
        esc(p.is_new ? NT('ntUpdate', '更新', 'Update') : NT('ntRedownload', '重新下载', 'Re-download')) + '</button>' +
        '</div>';
    }).join('');

    box.innerHTML = head + tip + (rows || '<div style="font-size:12px;color:var(--gray-500)">' +
      esc(NT('ntNoPacks', '该订单没有电台包。', 'This order has no station packs.')) + '</div>') +
      '<div style="display:flex;gap:8px;margin-top:10px">' +
      '<button type="button" id="rwNotifyCheckBtn" style="flex:1;padding:8px;background:transparent;' +
      'color:var(--gray-600,#64748b);border:1px solid var(--gray-300,#d1d5db);border-radius:8px;font-size:12px">' +
      esc(NT('ntCheckBtn', '检查更新', 'Check for updates')) + '</button>' +
      '<button type="button" id="rwNotifyUnbindBtn" style="flex:1;padding:8px;background:transparent;' +
      'color:var(--gray-500);border:1px solid var(--gray-300,#d1d5db);border-radius:8px;font-size:12px">' +
      esc(NT('ntUnbindBtn', '解除绑定', 'Unbind')) + '</button>' +
      '</div>' +
      '<div id="rwNotifyMsg" style="font-size:12px;color:var(--gray-500);margin-top:8px"></div>';

    Array.prototype.forEach.call(box.querySelectorAll('.rw-notify-upd'), function (b2) {
      b2.onclick = function () { updatePack(b2, b2.getAttribute('data-pack'), b2.getAttribute('data-url'), b2.getAttribute('data-title')); };
    });
    var cb = $('rwNotifyCheckBtn');
    if (cb) cb.onclick = function () { cb.disabled = true; check(true).then(function () { cb.disabled = false; }).catch(function () { cb.disabled = false; }); };
    var ub = $('rwNotifyUnbindBtn');
    if (ub) ub.onclick = function () {
      if (!confirm(NT('ntUnbindConfirm', '解除绑定后，本机将不再显示包更新。确定吗？',
        'After unbinding, pack updates will no longer appear on this device. Continue?'))) return;
      clearBinding(); renderCard(null); renderBanner(null);
    };
  }

  // 未授权订单的二次同意界面：说明用途、由买家主动点「同意并开通」
  function renderOptInPrompt(orderId, reason) {
    var box = $('rwNotifyBody');
    if (!box) return;
    box.innerHTML =
      '<div style="font-size:13px;color:#b0472f;font-weight:600;margin-bottom:8px">' +
      esc(NT('ntOptInTitle', '该订单未开启更新通知', 'Update notices are off for this order')) + '</div>' +
      '<div style="font-size:12px;color:var(--gray-600,#64748b);line-height:1.6;margin-bottom:10px">' +
      esc(NT('ntOptInDesc',
        '你在结账时没有勾选「允许接收更新通知」。若希望购买过的包有新增电台时收到提醒，可在此开通；开通后可随时关闭，且不影响已购买的下载权利。',
        'You did not tick "receive update notices" at checkout. You can enable it here to be notified when packs you bought gain new stations; you can turn it off at any time, and it does not affect your download rights.')) + '</div>' +
      '<button type="button" id="rwNotifyOptInBtn" style="width:100%;padding:10px;background:#b0472f;color:#fff;' +
      'border:none;border-radius:9px;font-size:14px;font-weight:600">' +
      esc(NT('ntOptInBtn', '同意并开通更新通知', 'Allow and enable notices')) + '</button>' +
      '<button type="button" id="rwNotifyCancelBtn" style="width:100%;padding:9px;margin-top:8px;background:transparent;' +
      'color:var(--gray-500);border:1px solid var(--gray-300,#d1d5db);border-radius:9px;font-size:13px">' +
      esc(NT('ntOptInLater', '暂不开通', 'Not now')) + '</button>' +
      '<div id="rwNotifyMsg" style="font-size:12px;color:var(--gray-500);margin-top:8px"></div>';
    var ok = $('rwNotifyOptInBtn');
    if (ok) ok.onclick = function () {
      ok.disabled = true;
      var msg = $('rwNotifyMsg');
      if (msg) msg.textContent = NT('ntOpting', '正在开通…', 'Enabling…');
      optIn(orderId).then(function () {
        if (msg) msg.textContent = NT('ntOptInOk', '已开通，正在检查更新…', 'Enabled. Checking for updates…');
        return check(true);
      }).catch(function (e) {
        ok.disabled = false;
        if (msg) msg.textContent = (e && e.message) ? e.message : NT('ntOptInFail', '开通失败', 'Could not enable');
      });
    };
    var cancel = $('rwNotifyCancelBtn');
    if (cancel) cancel.onclick = function () { renderCard(null); };
  }

  // 首页顶部横幅：仅有新版本时显示
  function renderBanner(j) {
    var el = $('rwUpdateBanner');
    if (!el) return;
    var n = (j && j.changedCount) || 0;
    if (!n) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    // 用 {n} 占位，使中英文语序都能自然表达（英文需 "N pack(s)" 而非 "you imported N"）
    var bannerText = NT('ntBannerNew', '你导入的 {n} 个包有新版本', '{n} imported pack(s) have new versions')
      .replace('{n}', '<b>' + n + '</b>');
    el.innerHTML = '<span style="flex:1">🔔 ' + bannerText + '</span>' +
      '<button type="button" id="rwBannerGo" style="padding:5px 10px;background:#fff;color:#b0472f;' +
      'border:none;border-radius:7px;font-size:12px;font-weight:700">' +
      esc(NT('ntBannerView', '查看', 'View')) + '</button>';
    var go = $('rwBannerGo');
    if (go) go.onclick = function () {
      try { if (window.switchPage) window.switchPage('mine'); } catch (e) {}
      // 卡片默认折叠：用户点「查看」是明确指向该卡片的动作，先展开再滚动
      try { if (window._mineCollapseExpand) window._mineCollapseExpand('rwNotifyCard'); } catch (e) {}
      var card = $('rwNotifyCard');
      if (card && card.scrollIntoView) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
  }

  // ── 一键更新：下载最新 JSON → replace 模式入库 ──
  function updatePack(btn, packId, url, title) {
    if (!packId || !url) return;
    var box = $('rwNotifyBody');
    var msg = $('rwNotifyMsg');
    btn.disabled = true;
    var old = btn.textContent;
    btn.textContent = NT('ntDownloading', '下载中…', 'Downloading…');
    fetch(API + url + '?fmt=json')
      .then(function (r) {
        if (!r.ok) throw new Error(NT('ntDownloadFail', '下载失败', 'Download failed') + ' (HTTP ' + r.status + ')');
        return r.text();
      })
      .then(function (text) {
        if (btn) btn.textContent = NT('ntWriting', '写入中…', 'Saving…');
        if (typeof window.rwImportStations !== 'function') throw new Error(NT('ntImportNotReady', '导入模块未就绪', 'Import module not ready'));
        return window.rwImportStations(text, packId + '.json', { replace: true });
      })
      .then(function (res) {
        if (msg) msg.textContent = '✅ ' + (title || packId) + ' ' +
          NT('ntUpdatedDone', '已更新（{n} 台写入）', 'updated ({n} stations written)')
            .replace('{n}', (res && res.added) || 0);
        btn.textContent = NT('ntUpdatedBadge', '已更新', 'Updated');
        btn.style.background = 'transparent';
        btn.style.color = 'var(--gray-500)';
        try {
          if (typeof window.loadStations === 'function') window.loadStations();
          if (typeof window.rwRefreshStats === 'function') window.rwRefreshStats();
        } catch (e) {}
        // 标记已读：把当前版本记为已确认，横幅随之收起
        return pull(true).then(function (j2) { renderCard(j2); renderBanner(j2); }).catch(function () {});
      })
      .catch(function (e) {
        btn.disabled = false;
        btn.textContent = old || NT('ntRetry', '重试', 'Retry');
        if (msg) msg.textContent = '❌ ' + (e && e.message ? e.message : NT('ntUpdateFail', '更新失败', 'Update failed'));
      });
    if (box) box.setAttribute('data-busy', '1');
  }

  // ── 对外 ──
  function check(ack) {
    return pull(!!ack).then(function (j) {
      renderCard(j); renderBanner(j); return j;
    }).catch(function (e) {
      renderCard(getCache() && getCache().data);
      throw e;
    });
  }

  // ── 深链：radioworkshop://bind?order=RW… ──
  // 商店页「发送到 App」点击后由系统拉起本 App，App plugin 抛 appUrlOpen。
  function handleDeepLink(url) {
    var m = /[?&]order=([^&#]+)/.exec(String(url || ''));
    if (!m) return false;
    var orderId;
    try { orderId = decodeURIComponent(m[1]); } catch (e) { orderId = m[1]; }
    if (!orderId) return false;
    bind(orderId).then(function () {
      return check(true);
    }).catch(function (e) {
      var msg = $('rwNotifyMsg');
      if (!msg) {
        // 卡片尚未渲染（首次启动即深链）：先渲染空白态再提示
        renderCard(null);
        msg = $('rwNotifyMsg');
      }
      if (msg) msg.textContent = e && e.message ? e.message : NT('ntBindFail', '绑定失败', 'Binding failed');
    }).then(function () {
      try { if (window.switchPage) window.switchPage('mine'); } catch (e) {}
      // 卡片默认折叠：用户点「查看」是明确指向该卡片的动作，先展开再滚动
      try { if (window._mineCollapseExpand) window._mineCollapseExpand('rwNotifyCard'); } catch (e) {}
      var card = $('rwNotifyCard');
      if (card && card.scrollIntoView) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    return true;
  }

  function initDeepLink() {
    var C = window.Capacitor;
    if (!C || !C.Plugins || !C.Plugins.App) return;   // 浏览器环境：无深链
    var P = C.Plugins.App;
    try {
      if (typeof P.addListener === 'function') {
        P.addListener('appUrlOpen', function (ev) { handleDeepLink(ev && ev.url); });
      }
      // 冷启动由外部 URL 唤起时，事件可能早于脚本加载，需主动取一次
      if (typeof P.getLaunchUrl === 'function') {
        P.getLaunchUrl().then(function (r) {
          if (r && r.url) handleDeepLink(r.url);
        }).catch(function () {});
      }
    } catch (e) {}
  }

  // 初次渲染：先用缓存秒出，再后台拉取
  function init() {
    var c = getCache();
    if (c && c.data) { renderCard(c.data); renderBanner(c.data); }
    else renderCard(null);
    initDeepLink();
    if (getBinding()) {
      check(false).catch(function () {});
    }
  }

  window.RWNotify = {
    bind: bind, optIn: optIn, pull: pull, check: check, init: init,
    getBinding: getBinding, clearBinding: clearBinding,
    renderCard: renderCard, renderBanner: renderBanner,
    handleDeepLink: handleDeepLink
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    setTimeout(init, 0);
  }

  // 语言切换后重绘卡片与横幅：本模块文案由 NT() 现取，不重绘会停留在旧语言。
  // 注意加载顺序：本文件在 index.html 中位于 event-bus.js 之前，
  // 因此不能在模块求值时直接 window.eventBus.on（那时 eventBus 还不存在）。
  // 做法是在 DOMContentLoaded 后再挂载一次，并保留较长延迟兜底。
  (function subscribeLanguage() {
    function redraw() {
      try {
        var c = getCache();
        if (c && c.data) { renderCard(c.data); renderBanner(c.data); }
        else { renderCard(null); }
      } catch (e) {}
    }
    var attached = false;
    function attach() {
      if (attached) return;
      if (window.eventBus && typeof window.eventBus.on === 'function') {
        window.eventBus.on('language-changed', redraw);
        attached = true;
      }
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', attach);
    } else {
      attach();
    }
    // 兜底：脚本以 defer 方式排序时，DOMContentLoaded 可能早于 event-bus.js 就绪
    setTimeout(attach, 0);
    setTimeout(attach, 400);
    setTimeout(attach, 1500);
  })();
})();
