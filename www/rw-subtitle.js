/**
 * rw-subtitle.js — 电台工坊「实时英文字幕」高级功能 UI
 *
 * iOS 原生：StoreKit IAP（月卡 / 1 小时体验 / 恢复购买），无激活码、无官网引导。
 * Web/PWA：官网激活码输入（保留既有链路）。
 * 字幕服务仍是寰宇听风同源 Worker，见 subtitle-client.js。
 *
 * 总闸：window.RWFeature('subtitlePremium')（rw-config.js）。关闭时整张卡从 DOM 移除，
 * 页面不出现任何字幕/价格/购买/激活码文案（首次提审形态）。
 */
(function () {
  'use strict';

  function byId(id) { return document.getElementById(id); }
  function info() { return byId('rwSubInfo'); }
  function enabled() { return !!(window.RWFeature && window.RWFeature('subtitlePremium')); }
  function ios() { return !!(window.RWLicense && typeof window.RWLicense.isIOS === 'function' && window.RWLicense.isIOS()); }

  function toast(msg, type) {
    if (!msg) return;
    try {
      var el = document.getElementById('rwSubToast');
      if (!el) {
        el = document.createElement('div');
        el.id = 'rwSubToast';
        el.style.cssText = 'position:fixed;left:50%;bottom:calc(88px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:16000;background:rgba(20,16,14,.92);color:#fff;padding:8px 18px;border-radius:9999px;font-size:13px;line-height:1.35;pointer-events:none;opacity:0;transition:opacity .18s;white-space:nowrap;max-width:82vw;overflow:hidden;text-overflow:ellipsis;';
        document.body.appendChild(el);
      }
      el.textContent = msg;
      el.style.color = type === 'error' ? '#ef4444' : type === 'success' ? '#22c55e' : '#f0a08f';
      el.style.opacity = '1';
      clearTimeout(el._timer);
      el._timer = setTimeout(function () { el.style.opacity = '0'; }, 3200);
    } catch (e) { /* 提示失败不影响播放 */ }
  }

  function purchaseError(e) {
    var reason = (e && e.reason) || 'store_error';
    return {
      user_cancelled: '已取消购买',
      pending: '购买待处理（如「询问购买」），审核通过后自动生效',
      already_used: '免费体验已使用，请订阅月卡',
      product_not_found: '商品尚未在 App Store Connect 配置',
      verify_failed: '购买凭证校验失败，请恢复购买或联系支持',
      store_error: 'App Store 暂不可用，请稍后重试',
      ios_iap_only: '请在 App 内完成购买',
    }[reason] || ('购买失败：' + reason);
  }

  var _productsLoaded = false;
  function loadProducts() {
    if (_productsLoaded || !ios() || !window.RWLicense.products) return;
    _productsLoaded = true;
    window.RWLicense.products().then(function (list) {
      (list || []).forEach(function (p) {
        if (!p || !p.price) return;
        if (/trial1h$/.test(p.productId)) {
          var b = byId('rwSubTrial');
          if (b) b.textContent = (p.title || '免费体验 1 小时') + ' · ' + p.price;
        } else if (/month$/.test(p.productId)) {
          var m = byId('rwSubMonthly');
          if (m) m.textContent = '订阅月卡 · ' + p.price + '/月';
        }
      });
    }).catch(function () { /* 静态价格兜底 */ });
  }

  function refresh() {
    if (!enabled()) return;
    var L = window.RWLicense;
    if (!L) return;
    var native = ios();

    var card = byId('rwSubCard');
    if (card) card.style.display = '';

    var webBox = byId('rwSubWebBox');
    if (webBox) webBox.style.display = native ? 'none' : '';
    var iapBox = byId('rwSubIapBox');
    if (iapBox) iapBox.style.display = native ? '' : 'none';
    if (native) loadProducts();

    var title = byId('rwSubTitle');
    var sub = byId('rwSubSub');
    if (native) {
      if (title) title.textContent = '实时英文字幕 · 高级功能';
      if (sub) sub.textContent = '英语台原文 + 中文译文 · 需联网';
    } else {
      if (title) title.textContent = 'CC 激活字幕';
      if (sub) sub.textContent = '实时英文字幕 · 官网获取激活码';
    }

    var box = info();
    if (box) {
      box.textContent = L.status();
      box.style.color = L.isUnlocked() ? 'var(--success, #16a34a)' : 'var(--gray-500)';
    }
    if (card) card.dataset.unlocked = L.isUnlocked() ? '1' : '0';
  }

  // ---------- iOS：App 内购买 ----------
  function rwPurchaseSubtitle(productId) {
    if (!enabled()) return;
    if (!window.RWLicense || !window.RWLicense.purchase) return;
    var btn = byId(productId === 'trial1h' ? 'rwSubTrial' : 'rwSubMonthly');
    var old = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '正在连接 App Store…'; }
    if (info()) info().textContent = '正在连接 App Store…';
    window.RWLicense.purchase(productId).then(function (res) {
      refresh();
      toast(res && res.kind === 'trial' ? '字幕已开通 · 1 小时体验' : '字幕已开通 · 月卡', 'success');
    }).catch(function (e) {
      refresh();
      var msg = purchaseError(e);
      toast(msg, e && e.reason === 'user_cancelled' ? 'info' : 'error');
      if (info()) info().textContent = msg;
    }).then(function () {
      if (btn) { btn.disabled = false; btn.textContent = old; }
    });
  }

  function rwRestoreSubtitle() {
    if (!enabled()) return;
    var btn = byId('rwSubRestore');
    var old = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '恢复中…'; }
    window.RWLicense.restore().then(function () {
      refresh();
      toast(window.RWLicense.isUnlocked() ? '已恢复购买' : '未找到可恢复的订阅', window.RWLicense.isUnlocked() ? 'success' : 'info');
    }).catch(function (e) {
      refresh();
      toast(purchaseError(e), 'error');
    }).then(function () {
      if (btn) { btn.disabled = false; btn.textContent = old || '恢复购买'; }
    });
  }

  // ---------- Web/PWA：官网激活码 ----------
  function rwActivateSubtitle() {
    if (!enabled()) return;
    var input = byId('rwSubCode');
    var code = input ? input.value.trim() : '';
    var btn = byId('rwSubActivate');
    if (!code) { toast('请输入激活码', 'error'); return; }
    if (btn) { btn.disabled = true; btn.textContent = '校验中…'; }
    if (info()) info().textContent = '正在校验激活码…';
    window.RWLicense.activate(code).then(function (res) {
      if (res && res.ok) {
        refresh();
        toast('字幕已解锁 · ' + (res.type === 'trial' ? '体验码 1 小时' : '月卡 30 天'), 'success');
        if (input) input.value = '';
      } else {
        refresh();
        var reason = (res && res.reason) || 'invalid_code';
        var msg = {
          invalid_code: '激活码无效，请核对后重试',
          device_mismatch: '此码已在其它设备激活，一码仅限一设备',
          network_error: '网络不可用，请联网后再激活',
          missing_device: '无法获取设备标识，请重试',
        }[reason] || ('激活失败：' + reason);
        toast(msg, 'error');
      }
    }).catch(function () {
      refresh(); toast('激活失败，请稍后重试', 'error');
    }).then(function () {
      if (btn) { btn.disabled = false; btn.textContent = '激活'; }
    });
  }

  window.rwPurchaseSubtitle = rwPurchaseSubtitle;
  window.rwRestoreSubtitle = rwRestoreSubtitle;
  window.rwActivateSubtitle = rwActivateSubtitle;
  window.rwRefreshSubtitleStatus = refresh;

  document.addEventListener('DOMContentLoaded', function () {
    if (!enabled()) {
      // 首次提审形态：卡片连 DOM 一起移除，避免任何付费 UI 被看见/被读到
      var card = byId('rwSubCard');
      if (card && card.parentNode) card.parentNode.removeChild(card);
      return;
    }
    refresh();
    setInterval(refresh, 30000); // 到期后状态自动刷新
    window.addEventListener('rw:license-changed', refresh);
  });

  console.log('[rw-subtitle] ' + (enabled()
    ? '字幕高级功能 UI 已加载（iOS=IAP / Web=激活码）'
    : '字幕高级功能已屏蔽（subtitlePremium=false，首次提审形态）'));
})();
