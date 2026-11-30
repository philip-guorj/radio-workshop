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
  var activeGroup = 'all';
  var keyword = '';
  // 一级分组（按 catalog 的 group 字段；老包归入「精选」）
  var GROUPS = [
    { key: 'all', zh: '全部', en: 'All' },
    { key: 'featured', zh: '精选', en: 'Featured' },
    { key: 'catScene', zh: '场景', en: 'Moods' },
    { key: 'catMusic', zh: '音乐', en: 'Music' },
    { key: 'catContent', zh: '内容', en: 'Content' },
    { key: 'catLanguage', zh: '语言', en: 'Languages' },
    { key: 'catRegion', zh: '洲', en: 'Continents' },
    { key: 'catCountry', zh: '国家', en: 'Countries' },
    { key: 'subtitle', zh: '字幕包', en: 'Subtitles' },
  ];
  var GROUP_ORDER = GROUPS.map(g => g.key);
  function packGroup(p) { return p.kind === 'subtitle' ? 'subtitle' : (p.group || 'featured'); }
  function groupName(key) {
    var g = GROUPS.filter(function (x) { return x.key === key; })[0];
    return g ? (lang === 'en' ? g.en : g.zh) : key;
  }

  // ── i18n 字典（UI 固定文案）──
  var I18N = {
    brand: { zh: '电台工坊', en: 'RadioWorkshop' },
    brandSub: { zh: 'RadioWorkshop · 类型包商店', en: 'RadioWorkshop · Type Pack Store' },
    gwLabel: { zh: '当前通道', en: 'Gateway' },
    introTitle: { zh: '按类型整理的电台清单', en: 'Radio lists, curated by type' },
    introDesc: {
      zh: '电台清单包是 M3U / JSON 文件（含台名/国家/语言/标签/码率等元数据），下载后在 App「我的 → 导入电台清单」导入即可收听。字幕功能与寰宇听风同源，是实时英文字幕（原文 + 中文译文）：买激活码后在 App「我的 → 激活字幕」输入即可开启，仅英语台、需联网。台目来自电台自身公开端点，非托管。',
      en: 'Station packs are M3U / JSON lists (name, country, language, tags, bitrate...): download and import under Me → Import Stations. Subtitles use the same real-time English caption service as Breeze Radio (original + Chinese translation): buy a code, enter it in Me → Activate Subtitles. English stations, internet required. Stations come from broadcasters\u2019 own public endpoints, not hosted.'
    },
    pricingNote: {
      zh: '按电台数定价：全库 ¥99 · 5000 台 ¥10 · 2000 台 ¥5 · 200–500 台 ¥1 · 100–200 台 ¥0.5 · 不足 100 台 ¥0.1（免费包除外）。音乐类包 ≥¥1。每包标注普通 / 无损电台数量。',
      en: 'Priced by station count: full library ¥99 · 5,000 ¥10 · 2,000 ¥5 · 200–500 ¥1 · 100–200 ¥0.5 · under 100 ¥0.1 (except free packs). Music packs ≥¥1. Each pack shows normal / lossless station counts.'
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
    cat_字幕: { zh: '字幕包', en: 'Subtitle Packs' },
    cat_none: { zh: '暂无该类型包。', en: 'No packs in this category.' },
    cat_load_fail: {
      zh: '商店目录加载失败，请确认已运行 build-packs.py 生成 catalog.json。',
      en: 'Could not load the catalog. Make sure build-packs.py has generated catalog.json.'
    },
    count: { zh: '台', en: 'stations' },
    countSub: { zh: '条字幕', en: 'cues' },
    countLicense: { zh: '小时', en: 'hours' },
    countLicenseDays: { zh: '天', en: 'days' },
    licenseLabel: { zh: '你的字幕激活码', en: 'Your subtitle activation code' },
    licenseCopy: { zh: '复制激活码', en: 'Copy code' },
    licenseHint: { zh: '在电台工坊 App「我的 → 激活字幕」输入此码。首次激活后开始计时，仅限本设备。', en: 'Enter this code in RadioWorkshop App → Me → Activate Subtitles. The clock starts at first activation, one device only.' },
    copied: { zh: '已复制', en: 'Copied' },
    lossless: { zh: '含无损 {n} 台', en: '{n} lossless' },
    tagSub: { zh: '实时字幕 · 激活码', en: 'Live subtitles · activation code' },
    tagHigh: { zh: '商业敏感度较高', en: 'Higher commercial sensitivity' },
    btnFree: { zh: '免费下载', en: 'Download free' },
    btnBuy: { zh: '购买', en: 'Buy' },
    free: { zh: '免费', en: 'Free' },
    order: { zh: '订单', en: 'Order' },
    manualNote: { zh: '手动发货通道', en: 'manual fulfillment' },
    dlM3u: { zh: '下载 .m3u8', en: 'Download .m3u8' },
    dlJson: { zh: '下载 .json', en: 'Download .json' },
    dlHint: {
      zh: '电台清单导入：文件存入手机「文件」App → 打开电台工坊 → 「我的 → 导入电台清单」→ 选此文件。字幕码在「我的 → 激活字幕」输入，英文台播放器点 CC 即可。',
      en: 'Station lists: save the file to your phone\u2019s Files app \u2192 open RadioWorkshop \u2192 Me \u2192 Import Station List. Subtitles: enter the code under Me \u2192 Activate Subtitles, then tap CC on an English station.'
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
    proofUpload: { zh: '上传付款凭证（微信转账成功截图）', en: 'Upload payment proof (WeChat transfer screenshot)' },
    proofHint: {
      zh: '或扫上方收款码付款后，把微信的「转账成功」截图上传，系统 AI 识别到账后自动解锁，无需等待卖家。',
      en: 'Or after paying, upload your WeChat “transfer succeeded” screenshot — the system AI verifies it and unlocks automatically, no wait for the seller.'
    },
    proofSubmitting: { zh: '正在 AI 识别凭证…', en: 'Verifying proof with AI…' },
    proofAuto: { zh: '✅ 已自动核账，解锁成功。', en: '✅ Payment verified, unlocked.' },
    proofManual: { zh: '凭证已提交，卖家核对后自动解锁。', en: 'Proof submitted; the seller will verify and it will unlock automatically.' },
    proofFail: { zh: '提交失败，请重试或联系卖家。', en: 'Submit failed; retry or contact the seller.' },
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
  var CAT_KEY = { '体验': 'cat_体验', '新闻': 'cat_新闻', '古典爵士': 'cat_古典爵士', '流行摇滚': 'cat_流行摇滚', '华语': 'cat_华语', '字幕': 'cat_字幕' };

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
      buildChips();
      render();
    }).catch(function () {
      $('grid').innerHTML = '<p class="empty">' + t('cat_load_fail') + '</p>';
    });
  }

  function buildChips() {
    var box = $('filters');
    box.innerHTML = '';
    GROUPS.forEach(function (g) {
      var b = document.createElement('button');
      b.className = 'chip' + (g.key === activeGroup ? ' active' : '');
      b.textContent = lang === 'en' ? g.en : g.zh;
      b.setAttribute('data-cat', g.key);
      b.onclick = function () {
        activeGroup = g.key;
        Array.prototype.forEach.call(box.querySelectorAll('.chip'), function (x) { x.classList.remove('active'); });
        b.classList.add('active');
        render();
      };
      box.appendChild(b);
    });
    // 二级 chips：当前组下的 category，点击后作为关键词过滤
    var sub = $('subfilters');
    sub.innerHTML = '';
    var cats = [];
    catalog.packs.forEach(function (p) {
      if (activeGroup !== 'all' && packGroup(p) !== activeGroup) return;
      var c = lang === 'en' ? (p.category_en || p.category) : (p.category || '');
      if (c && cats.indexOf(c) === -1) cats.push(c);
    });
    if (cats.length <= 1) return;
    cats.sort();
    cats.forEach(function (c) {
      var b = document.createElement('button');
      b.className = 'chip';
      b.textContent = c;
      b.setAttribute('data-cat2', c);
      b.onclick = function () {
        var input = $('search');
        input.value = (input.value && input.value.indexOf(c) >= 0) ? '' : c;
        keyword = input.value;
        Array.prototype.forEach.call(sub.querySelectorAll('.chip'), function (x) { x.classList.remove('active'); });
        if (input.value) b.classList.add('active');
        render();
      };
      sub.appendChild(b);
    });
  }

  function render() {
    var grid = $('grid');
    var kw = keyword.trim().toLowerCase();
    var packs = catalog.packs.filter(function (p) {
      if (activeGroup !== 'all' && packGroup(p) !== activeGroup) return false;
      if (!kw) return true;
      var hay = [p.id, p.title, p.title_en, p.category, p.category_en, p.desc, p.desc_en].join(' ').toLowerCase();
      return hay.indexOf(kw) >= 0;
    });
    // 按 group 排序、组内按台数降序
    packs.sort(function (a, b) {
      var ga = GROUP_ORDER.indexOf(packGroup(a)), gb = GROUP_ORDER.indexOf(packGroup(b));
      if (ga !== gb) return ga - gb;
      return (b.count || 0) - (a.count || 0);
    });
    grid.innerHTML = '';
    $('resultCount').textContent = packs.length + (lang === 'en' ? ' packs' : ' 个包');
    if (!packs.length) { grid.innerHTML = '<p class="empty">' + t('cat_none') + '</p>'; return; }
    var lastGroup = '';
    packs.forEach(function (p) {
      var g = packGroup(p);
      if (g !== lastGroup) {
        lastGroup = g;
        var h = document.createElement('div');
        h.className = 'group-title';
        h.textContent = groupName(g) + ' · ' + packs.filter(function (x) { return packGroup(x) === g; }).length;
        grid.appendChild(h);
      }
      var isSub = p.kind === 'subtitle';
      var isLic = p.kind === 'license';
      var el = document.createElement('article');
      el.className = 'card' + (p.type === 'free' ? ' free' : '');
      el.innerHTML =
        '<div class="card-top">' +
          '<span class="cat"></span>' +
          ((isSub || isLic) ? '<span class="tag sub">' + t('tagSub') + '</span>' : '') +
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
      var h = p.license_hours || 0;
      var licUnit = h >= 24 && h % 24 === 0 ? (h / 24) + ' ' + t('countLicenseDays') : h + ' ' + t('countLicense');
      var cnt = isLic ? licUnit
                      : (p.count || 0) + ' ' + t(isSub ? 'countSub' : 'count');
      if (!isSub && !isLic && typeof p.lossless_count === 'number') {
        cnt += ' · ' + t('lossless').replace('{n}', p.lossless_count);
      }
      el.querySelector('.count').textContent = cnt;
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
    pollOrder._stopped = false;
    var body = { packId: p.id, gateway: null, payer: {} };
    fetch(API + '/api/checkout', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then(function (r) { return r.json(); }).then(function (res) {
      if (res.status === 'pending') showPending(p, res);
      else if (res.licenseCode) showDownload(p, res);
      else if (res.downloadUrl) showDownload(p, res);
      else showNotConfigured(p, res);
    }).catch(function (e) { alert(t('checkoutFail') + e); });
  }

  // wechat 收款码：展示收款码 + 订单号，轮询 /api/order/status 直到卖家核到账解锁
  var _pendingOrder = null; // 当前 pending 订单号（上传凭证用）
  var _pendingPack = null;  // 当前 pending 包（解锁时直接 showDownload）
  function showPending(p, res) {
    var box = $('download-box');
    box.hidden = false;
    _pendingOrder = res.orderId || null;
    _pendingPack = p;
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
    // 重置凭证上传区（每次进入 pending 都清空，避免沿用上一单的文件/状态）
    resetProofBox();
    // 隐藏下载按钮直到解锁
    $('dl-m3u').style.display = 'none';
    $('dl-json').style.display = 'none';
    $('dl-note').textContent = t('polling');
    box.scrollIntoView({ behavior: 'smooth' });
    pollOrder(res.orderId, p);
  }

  // 上传付款凭证（原始图片二进制 → /api/order/proof，服务端转发同机「寰宇听风」OCR 自动核账）
  function resetProofBox() {
    var file = $('proof-file');
    if (file) file.value = '';
    var st = $('proof-status');
    if (st) { st.style.display = 'none'; st.textContent = ''; }
    var btn = $('proof-btn');
    if (btn) { btn.disabled = false; btn.textContent = t('proofUpload'); }
  }
  function uploadProof() {
    if (!_pendingOrder) return;
    var file = $('proof-file');
    var f = file && file.files && file.files[0];
    var st = $('proof-status');
    var btn = $('proof-btn');
    if (!f) { if (st) { st.style.display = ''; st.textContent = t('proofUpload') + ' ?'; } return; }
    var reader = new FileReader();
    reader.onload = function () {
      if (btn) { btn.disabled = true; btn.textContent = t('proofSubmitting'); }
      if (st) { st.style.display = ''; st.textContent = ''; }
      fetch(API + '/api/order/proof?orderId=' + encodeURIComponent(_pendingOrder), {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: reader.result, // ArrayBuffer
      }).then(function (r) { return r.json(); }).then(function (res) {
        if (res && res.ok && res.unlocked) {
          // 自动核账命中：立即出下载，不必等 5s 轮询（showDownload 内部会停掉仍在跑的 pollOrder）
          showDownload(_pendingPack, {
            orderId: _pendingOrder,
            downloadUrl: res.downloadUrl,
            licenseCode: res.licenseCode,
            gateway: 'wechat',
            note: t('proofAuto')
          });
          if (st) st.textContent = t('proofAuto');
        } else {
          if (st) { st.style.display = ''; st.textContent = (res && res.note) ? res.note : t('proofManual'); }
        }
        if (btn) btn.textContent = t('proofUpload');
      }).catch(function () {
        if (st) { st.style.display = ''; st.textContent = t('proofFail'); }
        if (btn) { btn.disabled = false; btn.textContent = t('proofUpload'); }
      });
    };
    reader.readAsArrayBuffer(f);
  }

  function pollOrder(orderId, p) {
    if (!orderId || pollOrder._stopped) return;
    pollOrder._timer = setTimeout(function () {
      fetch(API + '/api/order/status?orderId=' + encodeURIComponent(orderId))
        .then(function (r) { return r.json(); })
        .then(function (s) {
          if (s.found && s.status === 'paid' && (s.downloadUrl || s.licenseCode)) {
            clearInterval(pollOrder._timer);
            showDownload(p, { downloadUrl: s.downloadUrl, licenseCode: s.licenseCode, orderId: s.orderId || orderId, gateway: s.gateway });
          } else if (s.found && s.status === 'pending') {
            pollOrder(orderId, p); // 仍在等待，继续轮询
          }
          // not_found 等情况停止（避免死循环）
        })
        .catch(function () { pollOrder(orderId, p); }); // 网络抖动重试
    }, 5000);
  }

  // 字幕包/激活码不显示下载按钮；激活码显示在独立区域
  function applyDlButtons(p, url, code) {
    var isLic = p.kind === 'license' || !!code;
    var isSub = p.kind === 'subtitle';
    var m3u = $('dl-m3u');
    var js = $('dl-json');
    m3u.style.display = (url && !isSub && !isLic) ? '' : 'none';
    js.style.display = (url && !isLic) ? '' : 'none';
    if (url) {
      if (!isSub && !isLic) m3u.href = API + url + '?fmt=m3u8';
      if (!isLic) js.href = API + url + '?fmt=json';
    }
    $('license-box').hidden = !isLic;
    if (isLic) {
      $('license-code').textContent = code || '—';
      var hint = $('dl-hint');
      if (hint) hint.hidden = true;
    }
  }

  function showNotConfigured(p, res) {
    var box = $('download-box');
    box.hidden = false;
    $('dl-title').textContent = p.type === 'free' ? t('dlGenerated') : t('gatewayNotConfig');
    $('dl-text').textContent = res.note || (t('order') + ': ' + res.status);
    applyDlButtons(p, res.downloadUrl, res.licenseCode);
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
    applyDlButtons(p, res.downloadUrl, res.licenseCode);
    $('dl-note').textContent = res.note || '';
    // 隐藏收款码区（已解锁）
    var qr = $('qr-box'); if (qr) qr.hidden = true;
    box.scrollIntoView({ behavior: 'smooth' });
  }

  // 复制激活码
  $('license-copy').onclick = function () {
    var code = $('license-code').textContent || '';
    if (navigator.clipboard) navigator.clipboard.writeText(code).then(function () {
      $('license-copy').textContent = t('copied');
      setTimeout(function () { $('license-copy').textContent = t('licenseCopy'); }, 1800);
    });
  };

  // 上传付款凭证：点按钮 → 选图 → 自动提交（AI 识别到账则自动解锁）
  if ($('proof-btn')) $('proof-btn').onclick = function () { $('proof-file').click(); };
  if ($('proof-file')) $('proof-file').onchange = function () {
    if (this.files && this.files[0]) uploadProof();
  };

  // 搜索（分组 chips 在 buildChips() 里动态生成）
  $('search').addEventListener('input', function (e) {
    keyword = e.target.value || '';
    Array.prototype.forEach.call(document.querySelectorAll('#subfilters .chip'), function (x) { x.classList.remove('active'); });
    render();
  });

  // 语言切换
  Array.prototype.forEach.call(document.querySelectorAll('#lang-toggle button'), function (b) {
    b.onclick = function () {
      lang = b.getAttribute('data-lang');
      Array.prototype.forEach.call(document.querySelectorAll('#lang-toggle button'), function (x) { x.classList.remove('active'); });
      b.classList.add('active');
      applyStatic();
      buildChips();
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
