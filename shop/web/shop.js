/**
 * 电台工坊 · 官网商店前端（中英双语）
 * 拉 /api/catalog 渲染包卡片；筛选；下单（/api/checkout）→ 签发一次性下载链接 → 下载 m3u/json。
 * 默认按 navigator.language 选 中/英，可手动切换；包数据中英字段都来自 catalog.json。
 * 合规边界：本页是「App 外的官网」，可用 购买/下载。App 内零付费入口。
 */
(function () {
  'use strict';
  var API = ''; // 同源；跨域时改成 https://radiolist.ccbreeze.cloud
  var catalog = { packs: [] };

  // ── i18n 字典（UI 固定文案）──
  var I18N = {
    brand: { zh: '电台工坊', en: 'RadioWorkshop' },
    brandSub: { zh: 'RadioWorkshop · 类型包商店', en: 'RadioWorkshop · Type Pack Store' },
    gwLabel: { zh: '当前通道', en: 'Gateway' },
    introTitle: { zh: '按类型整理的电台清单', en: 'Radio lists, curated by type' },
    introDesc: {
      zh: '每个类型包是一份整理好的电台清单文件（M3U / JSON，含台名/国家/语言/标签/码率等元数据）。购买后下载文件，手动导入电台工坊 App 即可收听。台目来自电台自身公开端点，非托管。',
      en: 'Each type pack is a curated station list file (M3U / JSON, with name, country, language, tags, bitrate and other metadata). After purchase, download the file and import it into the RadioWorkshop app manually. Stations come from broadcasters\u2019 own public endpoints, not hosted.'
    },
    step1: { zh: '选类型包', en: 'Pick a pack' },
    step2: { zh: '支付 / 免费下载', en: 'Pay / download free' },
    step3: { zh: '下载文件', en: 'Download file' },
    step4: { zh: 'App「导入清单」', en: 'App \u201cImport\u201d' },
    cat_all: { zh: '全部', en: 'All' },
    cat_体验: { zh: '体验', en: 'Experience' },
    cat_新闻: { zh: '新闻', en: 'News' },
    cat_古典爵士: { zh: '古典爵士', en: 'Classical & Jazz' },
    cat_流行摇滚: { zh: '流行摇滚', en: 'Pop & Rock' },
    cat_华语: { zh: '华语', en: 'Chinese' },
    cat_none: { zh: '暂无该类型包。', en: 'No packs in this category.' },
    cat_load_fail: {
      zh: '商店目录加载失败，请确认已运行 build-packs.py 生成 catalog.json。',
      en: 'Could not load the catalog. Make sure build-packs.py has generated catalog.json.'
    },
    count: { zh: '台', en: 'stations' },
    tagHigh: { zh: '商业敏感度较高', en: 'Higher commercial sensitivity' },
    btnFree: { zh: '免费下载', en: 'Download free' },
    btnBuy: { zh: '购买', en: 'Buy' },
    free: { zh: '免费', en: 'Free' },
    order: { zh: '订单', en: 'Order' },
    manualNote: { zh: '手动发货通道', en: 'manual fulfillment' },
    dlM3u: { zh: '下载 .m3u8', en: 'Download .m3u8' },
    dlJson: { zh: '下载 .json', en: 'Download .json' },
    dlHint: {
      zh: '导入方法：把文件存入手机「文件」App → 打开电台工坊 → 顶部「导入清单」→ 选此文件。（或电脑下载后用 AirDrop / 数据线传到手机。）',
      en: 'To import: save the file to your phone\u2019s Files app \u2192 open RadioWorkshop \u2192 tap \u201cImport\u201d at the top \u2192 choose this file. (Or download on a computer and AirDrop / USB-transfer it to your phone.)'
    },
    paidNote: {
      zh: '生产环境请配置 GATEWAY=stripe|wechat|alipay 与商户凭据后，本页即可真实收款并签发下载。',
      en: 'In production, set GATEWAY=stripe|wechat|alipay with merchant credentials to enable real payment and download issuance.'
    },
    payScan: {
      zh: '请用微信「扫一扫」付款 ¥{amt}。付款后卖家到账确认，本页自动解锁下载。',
      en: 'Scan with WeChat to pay ¥{amt}. After the seller confirms receipt, this page unlocks the download automatically.'
    },
    polling: {
      zh: '等待卖家确认到账… 本页面每 5 秒轮询一次订单状态，到账后自动显示下载按钮。',
      en: 'Waiting for the seller to confirm payment… this page polls every 5s and shows the download buttons automatically once paid.'
    },
    orderNo: { zh: '订单号', en: 'Order no.' },
    checkoutFail: { zh: '下单失败：', en: 'Checkout failed: ' },
    gatewayNotConfig: { zh: '⏳ 支付通道未配置', en: '\u23f3 Payment gateway not configured' },
    gatewayPending: { zh: '⏳ 待付款', en: '\u23f3 Awaiting payment' },
    dlGenerated: { zh: '✅ 下载链接已生成', en: '\u2705 Download link ready' },
    footer: {
      zh: '台目来自电台自身公开端点，非托管 · 权利人投诉 24h 内下架（takedown）· 电台工坊 是一个用户自建电台信息工具。',
      en: 'Stations come from broadcasters\u2019 own public endpoints, not hosted \u00b7 takedown within 24h of a rights holder\u2019s request \u00b7 RadioWorkshop is a user-built radio toolkit.'
    }
  };

  // 包类别中文名 → 字典 key 的映射（用于 chips 与卡片类别）
  var CAT_KEY = { '体验': 'cat_体验', '新闻': 'cat_新闻', '古典爵士': 'cat_古典爵士', '流行摇滚': 'cat_流行摇滚', '华语': 'cat_华语' };

  var lang = (navigator.language || '').toLowerCase().indexOf('en') === 0 ? 'en' : 'zh';

  function t(key) { return (I18N[key] && I18N[key][lang]) || I18N[key].zh || key; }
  function $(id) { return document.getElementById(id); }
  function packTitle(p) { return lang === 'en' ? (p.title_en || p.title) : p.title; }
  function packDesc(p) { return lang === 'en' ? (p.desc_en || p.desc) : (p.desc || ''); }
  function packCat(p) { return lang === 'en' ? (p.category_en || p.category) : (p.category || p.type); }
  function price(p) { return p.type === 'free' ? t('free') : '\u00a5' + p.price_cny; }

  // 应用 UI 固定文案（data-i18n）
  function applyStatic() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-i18n]'), function (el) {
      var key = el.getAttribute('data-i18n');
      if (I18N[key]) el.textContent = t(key);
    });
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  }

  function load() {
    fetch(API + '/api/catalog').then(function (r) { return r.json(); }).then(function (data) {
      catalog = data.catalog || { packs: [] };
      var gw = data.gateway;
      if (gw && gw !== 'manual') { var g = $('gw'); g.hidden = false; $('gw-name').textContent = gw; }
      render();
    }).catch(function () {
      $('grid').innerHTML = '<p class="empty">' + t('cat_load_fail') + '</p>';
    });
  }

  function render() {
    // 当前激活 chip 的 category 值（中/英文都能匹配，按 data-cat 原文比较）
    var active = document.querySelector('.chip.active');
    var cat = active ? active.getAttribute('data-cat') : 'all';
    var grid = $('grid');
    var packs = catalog.packs.filter(function (p) {
      if (cat === 'all') return true;
      // chips 的 data-cat 是中文类别名，p.category 是中文；p.category_en 是英文
      return p.category === cat || p.category_en === cat || p.category === (lang === 'en' ? p.category_en : p.category);
    });
    grid.innerHTML = '';
    if (!packs.length) { grid.innerHTML = '<p class="empty">' + t('cat_none') + '</p>'; return; }
    packs.forEach(function (p) {
      var el = document.createElement('article');
      el.className = 'card' + (p.type === 'free' ? ' free' : '');
      el.innerHTML =
        '<div class="card-top">' +
          '<span class="cat"></span>' +
          (p.commercial_sensitivity === 'high' ? '<span class="tag warn">' + t('tagHigh') + '</span>' : '') +
          '<span class="count"></span>' +
        '</div>' +
        '<h3></h3>' +
        '<p class="desc"></p>' +
        '<div class="card-bottom">' +
          '<span class="price ' + (p.type === 'free' ? 'free' : '') + '"></span>' +
          '<button class="btn ' + (p.type === 'free' ? 'primary' : '') + '"></button>' +
        '</div>';
      el.querySelector('.cat').textContent = packCat(p);
      el.querySelector('.count').textContent = (p.count || 0) + ' ' + t('count');
      el.querySelector('h3').textContent = packTitle(p);
      el.querySelector('.desc').textContent = packDesc(p);
      el.querySelector('.price').textContent = price(p);
      var btn = el.querySelector('button');
      btn.textContent = p.type === 'free' ? t('btnFree') : t('btnBuy');
      btn.onclick = function () { checkout(p); };
      grid.appendChild(el);
    });
  }

  function checkout(p) {
    var body = { packId: p.id, gateway: null, payer: {} };
    fetch(API + '/api/checkout', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then(function (r) { return r.json(); }).then(function (res) {
      if (res.status === 'pending') showPending(p, res);
      else if (res.downloadUrl) showDownload(p, res);
      else showNotConfigured(p, res);
    }).catch(function (e) { alert(t('checkoutFail') + e); });
  }

  // wechat 收款码：展示收款码 + 订单号，轮询 /api/order/status 直到卖家核到账解锁
  function showPending(p, res) {
    var box = $('download-box');
    box.hidden = false;
    $('dl-title').textContent = t('gatewayPending') + ' \u201c' + packTitle(p) + '\u201d';
    $('dl-text').textContent = t('payScan').replace('{amt}', res.amount_cny != null ? res.amount_cny : p.price_cny);
    // 收款码区
    var qr = $('qr-box');
    qr.hidden = false;
    var img = $('qr-img');
    // 强制重新加载收款码（缓存）
    img.style.display = '';
    img.src = API + (res.qrUrl || '/wechat-pay-qr.png') + '?t=' + Date.now();
    $('qr-order-id').textContent = res.orderId || '';
    // 隐藏下载按钮直到解锁
    $('dl-m3u').style.display = 'none';
    $('dl-json').style.display = 'none';
    $('dl-note').textContent = t('polling');
    box.scrollIntoView({ behavior: 'smooth' });
    pollOrder(res.orderId, p);
  }

  function pollOrder(orderId, p) {
    if (!orderId || pollOrder._stopped) return;
    pollOrder._timer = setTimeout(function () {
      fetch(API + '/api/order/status?orderId=' + encodeURIComponent(orderId))
        .then(function (r) { return r.json(); })
        .then(function (s) {
          if (s.found && s.status === 'paid' && s.downloadUrl) {
            clearInterval(pollOrder._timer);
            showDownload(p, { downloadUrl: s.downloadUrl, orderId: s.orderId || orderId, gateway: s.gateway });
          } else if (s.found && s.status === 'pending') {
            pollOrder(orderId, p); // 仍在等待，继续轮询
          }
          // not_found 等情况停止（避免死循环）
        })
        .catch(function () { pollOrder(orderId, p); }); // 网络抖动重试
    }, 5000);
  }

  function showNotConfigured(p, res) {
    var box = $('download-box');
    box.hidden = false;
    $('dl-title').textContent = p.type === 'free' ? t('dlGenerated') : t('gatewayNotConfig');
    $('dl-text').textContent = res.note || (t('order') + ': ' + res.status);
    $('dl-m3u').style.display = res.downloadUrl ? '' : 'none';
    $('dl-json').style.display = res.downloadUrl ? '' : 'none';
    if (res.downloadUrl) {
      $('dl-m3u').href = API + res.downloadUrl + '?fmt=m3u8';
      $('dl-json').href = API + res.downloadUrl + '?fmt=json';
    }
    $('dl-note').textContent = p.type === 'paid' ? t('paidNote') : '';
    box.scrollIntoView({ behavior: 'smooth' });
  }

  function showDownload(p, res) {
    // 停止仍在进行的轮询
    if (pollOrder._timer) { clearTimeout(pollOrder._timer); pollOrder._timer = null; }
    pollOrder._stopped = true;
    var box = $('download-box');
    box.hidden = false;
    $('dl-title').textContent = t('dlGenerated') + ' \u201c' + packTitle(p) + '\u201d';
    $('dl-text').textContent = t('order') + ' ' + res.orderId + ' \u00b7 ' + price(p) +
      (res.gateway === 'manual' ? ' \u00b7 ' + t('manualNote') : '');
    $('dl-m3u').style.display = ''; $('dl-json').style.display = '';
    $('dl-m3u').href = API + res.downloadUrl + '?fmt=m3u8';
    $('dl-json').href = API + res.downloadUrl + '?fmt=json';
    $('dl-note').textContent = res.note || '';
    // 隐藏收款码区（已解锁）
    var qr = $('qr-box'); if (qr) qr.hidden = true;
    box.scrollIntoView({ behavior: 'smooth' });
  }

  // 筛选 chips
  Array.prototype.forEach.call(document.querySelectorAll('.chip'), function (c) {
    c.onclick = function () {
      Array.prototype.forEach.call(document.querySelectorAll('.chip'), function (x) { x.classList.remove('active'); });
      c.classList.add('active');
      render();
    };
  });

  // 语言切换
  Array.prototype.forEach.call(document.querySelectorAll('#lang-toggle button'), function (b) {
    b.onclick = function () {
      lang = b.getAttribute('data-lang');
      Array.prototype.forEach.call(document.querySelectorAll('#lang-toggle button'), function (x) { x.classList.remove('active'); });
      b.classList.add('active');
      applyStatic();
      render();
    };
  });

  applyStatic();
  // 语言切换按钮初始高亮
  var initial = document.querySelector('#lang-toggle button[data-lang="' + lang + '"]');
  if (initial) {
    Array.prototype.forEach.call(document.querySelectorAll('#lang-toggle button'), function (x) { x.classList.remove('active'); });
    initial.classList.add('active');
  }
  load();
})();
