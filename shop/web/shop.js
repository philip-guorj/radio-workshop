/**
 * 电台工坊 · 官网商店前端（移动端优先 / 中英双语）
 * 目录 → 一级分组 + 二级细分 + 关键词 → 加购 → 一次结算 → 逐包下载 / 字幕激活码。
 * 支持「凭订单号取回下载」：订单保存在本机 localStorage，付款等待中也能稍后回来取。
 * 合规边界：支付发生在官网（App 外）；App 内零付费入口，只接受用户手动导入文件。
 */
(function () {
  'use strict';
  var API = ''; // 同源；跨域时改成 https://radioworkshop.ccbreeze.cloud
  var CART_KEY = 'rw-shop-cart-v1';
  var ORDERS_KEY = 'rw-shop-orders-v1';
  var catalog = { packs: [] };
  var byId = {};
  var lang = (navigator.language || '').toLowerCase().indexOf('en') === 0 ? 'en' : 'zh';
  var activeGroup = 'featured'; // 默认展示精选包
  var subCat = '';
  // 商店不卖字幕/激活码（kind=license）与字幕数据包（kind=subtitle）
  var HIDE_KINDS = { subtitle: true, license: true };
  var keyword = '';
  var cart = [];
  var recentOrders = [];

  var GROUPS = [
    { key: 'all', zh: '全部', en: 'All' },
    { key: 'featured', zh: '精选', en: 'Featured' },
    { key: 'catScene', zh: '场景', en: 'Moods' },
    { key: 'catMusic', zh: '音乐', en: 'Music' },
    { key: 'catContent', zh: '内容', en: 'Content' },
    { key: 'catLanguage', zh: '语言', en: 'Languages' },
    { key: 'catRegion', zh: '洲', en: 'Continents' },
    { key: 'catCountry', zh: '国家/地区', en: 'Countries' },
  ];
  var GROUP_ORDER = GROUPS.map(function (g) { return g.key; });

  var I18N = {
    brand: { zh: '电台工坊', en: 'RadioWorkshop' },
    brandSub: { zh: 'RadioWorkshop · 电台清单商店', en: 'RadioWorkshop · Station Pack Store' },
    gwLabel: { zh: '当前通道', en: 'Gateway' },
    introTitle: { zh: '按类型整理的电台清单', en: 'Radio lists, curated by type' },
    introDesc: {
      zh: '电台清单包是 M3U / JSON 文件（含台名/国家/语言/标签/码率/台标等元数据）。M3U 采用标准 IPTV 扩展属性（tvg-country / tvg-language / tvg-logo），除导入 App 外，也能直接拖进 VLC、Kodi、IPTVnator 播放。选好需要的包加入购物车，一次结算后逐个下载，在 App「我的 → 导入清单」导入即可收听。台目来自电台自身公开端点，非托管。',
      en: 'Station packs are M3U / JSON lists (name, country, language, tags, bitrate, logo...). The M3U files use standard IPTV attributes (tvg-country / tvg-language / tvg-logo), so they also open directly in VLC, Kodi or IPTVnator. Add packs to the cart, check out once, download each file and import under Me → Import Stations. Stations come from broadcasters’ own public endpoints, not hosted.'
    },
    pricingNote: {
      zh: '按电台数定价：全库 ¥99 · 5000 台 ¥10 · 2000 台 ¥5 · 200–500 台 ¥1 · 100–200 台 ¥0.5 · 不足 100 台 ¥0.1（免费包除外）。音乐类包 ≥¥1。每包标注普通 / 无损电台数量。',
      en: 'Priced by station count: full library ¥99 · 5,000 ¥10 · 2,000 ¥5 · 200–500 ¥1 · 100–200 ¥0.5 · under 100 ¥0.1 (except free packs). Music packs ≥¥1. Each pack shows normal / lossless counts.'
    },
    step1: { zh: '筛选 / 加购', en: 'Filter & add' },
    step2: { zh: '统一结账', en: 'Check out once' },
    step3: { zh: '下载文件', en: 'Download files' },
    step4: { zh: 'App「导入清单」', en: 'App “Import”' },
    subfilterLabel: { zh: '细分', en: 'Refine' },
    subfilterAll: { zh: '全部分类', en: 'All categories' },
    searchPlaceholder: { zh: '搜索包：国家 / 语言 / 场景 / 包号…', en: 'Search: country / language / mood / pack ID…' },
    subfilterSearch: { zh: '搜索', en: 'Search' },
    subfilterNone: { zh: '没有匹配的分类', en: 'No matching category' },
    count: { zh: '台', en: 'stations' },
    countSub: { zh: '条字幕', en: 'cues' },
    countLicense: { zh: '小时', en: 'hours' },
    countLicenseDays: { zh: '天', en: 'days' },
    lossless: { zh: '含无损 {n} 台', en: '{n} lossless' },
    tagSub: { zh: '实时字幕 · 激活码', en: 'Live subtitles · code' },
    tagHigh: { zh: '商业敏感度较高', en: 'Higher commercial sensitivity' },
    btnAdd: { zh: '加入购物车', en: 'Add to cart' },
    btnFree: { zh: '免费加购', en: 'Add free' },
    added: { zh: '已加入 ✓', en: 'Added ✓' },
    free: { zh: '免费', en: 'Free' },
    cat_none: { zh: '没有符合条件的包，换个筛选或关键词试试。', en: 'No packs match. Try another filter or keyword.' },
    cat_load_fail: { zh: '商店目录加载失败，请确认已生成 catalog.json。', en: 'Could not load the catalog. Make sure catalog.json exists.' },
    trustTitle: {
      zh: '每一台，都经过了体检',
      en: 'Every station has been health-checked'
    },
    trustNote: {
      zh: '检测数据为 2026-11-30 离线快照：46992 台可出声（全库 audio_ok 通过）、覆盖 218 个国家/地区、其中 2336 台无损（bitrate ≥ 320k 或 FLAC/ALAC）。台目为电台自身公开端点，非托管、不转码。',
      en: 'Detection data is a 2026-11-30 offline snapshot: 46,992 stations passed the play test, covering 218 countries/regions, 2,336 of them lossless (bitrate ≥ 320k or FLAC/ALAC). Station URLs are broadcasters’ own public endpoints — not hosted, not transcoded.'
    },
    statStations: { zh: '实测可出声电台', en: 'playable stations' },
    statCountries: { zh: '国家 / 地区', en: 'countries / regions' },
    statLossless: { zh: '无损电台', en: 'lossless stations' },
    statLanguages: { zh: '语言', en: 'languages' },
    trustStep1: { zh: '逐台探测', en: 'Probe each stream' },
    trustStep1d: { zh: '服务器直接请求每台的公开流端点，确认真能出声，过滤死台、假台。', en: 'We request each station’s public stream endpoint and confirm it actually plays, filtering out dead or fake entries.' },
    trustStep2: { zh: '打分分级', en: 'Score & grade' },
    trustStep2d: { zh: '按码率与编码识别无损（≥ 320k / FLAC·ALAC），逐台打质量分，挑台按热度 + 质量排。', en: 'Lossless detection (≥320k / FLAC·ALAC) plus a per-station quality score; packs are sorted by popularity and quality.' },
    trustStep3: { zh: '标注交付', en: 'Deliver labeled' },
    trustStep3d: { zh: '每个包都标普通 / 无损台数，导入即听；不托管、不转码，台目仍是电台自己的端点。', en: 'Every pack is labeled with normal / lossless counts. Import and listen — no hosting, no transcoding; the streams stay with the broadcasters.' },
    packs: { zh: ' 个包', en: ' packs' },
    cartTitle: { zh: '购物车', en: 'Cart' },
    cartItems: { zh: ' 个包', en: ' items' },
    cartEmpty: { zh: '购物车还是空的，挑几个包吧。', en: 'Your cart is empty. Pick a few packs.' },
    remove: { zh: '移除', en: 'Remove' },
    subtotal: { zh: '合计', en: 'Total' },
    checkout: { zh: '统一结账', en: 'Check out' },
    checkingOut: { zh: '正在下单…', en: 'Placing order…' },
    checkoutHint: { zh: '一次结算所有包；付款后逐个下载，免费包无需付款。', en: 'One payment for all packs; download each after unlocking. Free packs need no payment.' },
    viewCart: { zh: '查看购物车', en: 'View cart' },
    orderLookup: { zh: '凭订单号取回下载', en: 'Recover downloads by order no.' },
    lookup: { zh: '查询', en: 'Look up' },
    lookupPlaceholder: { zh: '输入 RW... 订单号', en: 'Enter RW... order no.' },
    lookupNone: { zh: '没有查到这个订单。', en: 'Order not found.' },
    filterReset: { zh: '重新筛选', en: 'Reset' },
    backToShop: { zh: '回商店改选', en: 'Back to shop' },
    cartEdit: { zh: '可移除或改选，结账前随时调整。', en: 'Remove or swap items any time before checkout.' },
    order: { zh: '订单', en: 'Order' },
    orderNo: { zh: '订单号', en: 'Order no.' },
    manualNote: { zh: '手动发货通道', en: 'manual fulfillment' },
    dlM3u: { zh: '下载 .m3u8', en: 'Download .m3u8' },
    dlJson: { zh: '下载 .json', en: 'Download .json' },
    bundleTitle: { zh: '📦 合并包（推荐）：所有电台包合成一个文件，一次下载、一次导入', en: '📦 Combined pack (recommended): all packs in one file — download once, import once' },
    bundleM3u: { zh: '合并下载 .m3u8', en: 'Combined .m3u8' },
    bundleJson: { zh: '合并下载 .json', en: 'Combined .json' },
    bundleNote: { zh: '已按流地址去掉重复电台；原有逐包下载仍可用。', en: 'Duplicate streams removed by URL; per-pack downloads still available.' },
    dlHint: {
      zh: '导入方法：把文件存入手机「文件」App → 打开电台工坊 → 「我的 → 导入清单」→ 选此文件。字幕码在「我的 → 激活字幕」输入。M3U 与 JSON 内容等价，下一种即可（M3U 体积更小、VLC / Kodi 也能直接打开）。',
      en: 'Save the file to your phone’s Files app → open RadioWorkshop → Me → Import Stations. Enter subtitle codes under Me → Activate Subtitles. M3U and JSON carry the same stations — grab either one (M3U is smaller and opens directly in VLC / Kodi).'
    },
    dlGenerated: { zh: '✅ 下载已解锁', en: '✅ Downloads unlocked' },
    gatewayNotConfig: { zh: '⏳ 支付通道未配置', en: '⏳ Payment gateway not configured' },
    gatewayPending: { zh: '⏳ 待付款', en: '⏳ Awaiting payment' },
    payScan: { zh: '请用微信「扫一扫」付款 ¥{amt}。付款后卖家到账确认，本页自动解锁全部下载。', en: 'Scan with WeChat to pay ¥{amt}. All downloads unlock after the seller confirms receipt.' },
    polling: { zh: '等待确认到账… 本页每 5 秒轮询一次，到账后自动显示下载按钮；也可上传付款凭证立即核账。', en: 'Waiting for payment confirmation… this page polls every 5s; you can also upload a payment screenshot to verify instantly.' },
    proofUpload: { zh: '上传付款凭证（微信转账成功截图）', en: 'Upload payment proof (WeChat transfer screenshot)' },
    proofHint: { zh: '或扫上方收款码付款后，把微信的「转账成功」截图上传，系统 AI 识别到账后自动解锁，无需等待卖家。', en: 'Or after paying, upload your WeChat “transfer succeeded” screenshot — AI verification unlocks instantly.' },
    proofSubmitting: { zh: '正在识别凭证…', en: 'Verifying proof…' },
    proofAuto: { zh: '✅ 已自动核账，解锁成功。', en: '✅ Payment verified, unlocked.' },
    proofManual: { zh: '凭证已提交，卖家核对后自动解锁。', en: 'Proof submitted; the seller will verify and unlock.' },
    proofFail: { zh: '提交失败，请重试或联系卖家。', en: 'Submit failed; retry or contact the seller.' },
    qrMissing: { zh: '收款码图片未放置', en: 'QR code image missing' },
    qrMissingHint: { zh: '请把卖家微信收款码放到 shop/web/wechat-pay-qr.png，或等卖家通过订单号发放。', en: 'Place the seller’s WeChat QR at shop/web/wechat-pay-qr.png, or wait for manual fulfillment.' },
    checkoutFail: { zh: '下单失败：', en: 'Checkout failed: ' },
    licenseCode: { zh: '激活码', en: 'Activation code' },
    copy: { zh: '复制', en: 'Copy' },
    copied: { zh: '已复制', en: 'Copied' },
    appDlTitle: { zh: '电台工坊 App', en: 'RadioWorkshop App' },
    appDlDesc: {
      zh: '安卓 App 装好后，在「我的 → 导入清单」导入你购买的包即可收听；免费包无需登录。APK 从本域名直链安装，无需应用商店。',
      en: 'After installing the Android app, import your packs under Me → Import Stations to start listening; free packs need no login. The APK installs via this domain’s direct link — no app store.'
    },
    appDlBtn: { zh: '下载安卓 APK', en: 'Download Android APK' },
    appDlHint: {
      zh: '安装时若提示「未知来源」，允许「电台工坊」即可；文件请认准本域名直链，勿从第三方渠道下载。',
      en: 'If prompted about “unknown source” during install, allow “RadioWorkshop”. Always grab the file from this domain’s direct link, not a third party.'
    },
    footer: {
      zh: '台目来自电台自身公开端点，非托管 · 权利人投诉 24h 内下架（takedown）· 电台工坊 是一个用户自建电台信息工具。',
      en: 'Stations come from broadcasters’ own public endpoints, not hosted · takedown within 24h of a rights holder’s request · RadioWorkshop is a user-built radio toolkit.'
    }
  };

  function t(key) { return (I18N[key] && I18N[key][lang]) || (I18N[key] && I18N[key].zh) || key; }
  function $(id) { return document.getElementById(id); }
  function packGroup(p) { return (p.kind === 'subtitle' || p.kind === 'license') ? 'subtitle' : (p.group || 'featured'); }
  function groupName(key) {
    var g = GROUPS.filter(function (x) { return x.key === key; })[0];
    return g ? (lang === 'en' ? g.en : g.zh) : key;
  }
  function packTitle(p) { return lang === 'en' ? (p.title_en || p.title) : p.title; }
  function packDesc(p) { return lang === 'en' ? (p.desc_en || p.desc || '') : (p.desc || ''); }
  function packCat(p) { return lang === 'en' ? (p.category_en || p.category || '') : (p.category || ''); }
  function price(p) { return (p.type === 'free' || !p.price_cny) ? t('free') : '¥' + p.price_cny; }
  function amountText(n) { return '¥' + (Number(n || 0)).toFixed(2).replace(/\.00$/, ''); }
  function esc(s) { return String(s == null ? '' : s); }

  function applyStatic() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-i18n]'), function (el) {
      var key = el.getAttribute('data-i18n');
      if (I18N[key]) el.textContent = t(key);
    });
    renderTrustStats();
    $('search').placeholder = t('searchPlaceholder');
    $('lookup-order').placeholder = t('lookupPlaceholder');
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  }

  // ── 目录加载 + 筛选 ──
  function load() {
    fetch(API + '/api/catalog').then(function (r) { return r.json(); }).then(function (data) {
      catalog = data.catalog || { packs: [] };
      catalog.packs = catalog.packs.filter(function (p) { return !HIDE_KINDS[p.kind]; }); // 商店不卖字幕/激活码
      byId = {};
      catalog.packs.forEach(function (p) { byId[p.id] = p; });
      var gw = data.gateway;
      if (gw && gw !== 'manual') { $('gw').hidden = false; $('gw-name').textContent = gw; }
      cart = cart.filter(function (id) { return !!byId[id]; });
      saveCart(false);
      buildChips(); buildSubSelect(); render(); renderCart(); renderRecentOrders();
    })    .catch(function () {
      $('grid').innerHTML = '<p class="empty">' + t('cat_load_fail') + '</p>';
    });
  }

  // 检测数据看板（服务器检测优势：全库口径，非单包口径）
  var TRUST_STATS = [
    { key: 'stations', zh: '46,992', en: '46,992' },
    { key: 'countries', zh: '218', en: '218' },
    { key: 'lossless', zh: '2,336', en: '2,336' },
    { key: 'languages', zh: '139', en: '139' },
  ];
  function renderTrustStats() {
    var box = $('trust-stats');
    if (!box) return;
    box.innerHTML = '';
    TRUST_STATS.forEach(function (s) {
      var d = document.createElement('div');
      d.className = 'trust-stat';
      d.innerHTML = '<b>' + (lang === 'en' ? s.en : s.zh) + '</b><i>' + t('stat' + s.key.charAt(0).toUpperCase() + s.key.slice(1)) + '</i>';
      box.appendChild(d);
    });
  }

  function resetFilters() {
    activeGroup = 'featured'; subCat = ''; keyword = '';
    $('search').value = '';
    syncFilterReset();
    buildChips(); buildSubSelect(); render();
  }
  function syncFilterReset() {
    $('filter-reset').hidden = activeGroup === 'featured' && !subCat && !keyword;
  }
  function selectSubCat(c) {
    subCat = c;
    $('category-select').value = c;
    var ac = $('category-ac');
    if (!ac.hidden) {
      $('category-ac-input').value = '';
      $('category-ac-list').innerHTML = '';
    }
    render(); syncFilterReset();
  }
  function buildChips() {
    var box = $('filters');
    box.innerHTML = '';
    GROUPS.forEach(function (g) {
      var n = catalog.packs.filter(function (p) { return g.key === 'all' || packGroup(p) === g.key; }).length;
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip' + (g.key === activeGroup ? ' active' : '');
      b.textContent = (lang === 'en' ? g.en : g.zh) + ' ' + n;
      b.onclick = function () {
        activeGroup = g.key; subCat = ''; buildChips(); buildSubSelect(); render(); syncFilterReset();
      };
      box.appendChild(b);
    });
  }

  function subLabel(cat) {
    var hasCat = lang === 'en';
    var p = catalog.packs.filter(function (x) {
      return (hasCat ? x.category_en : x.category) === cat;
    })[0];
    return hasCat ? p.category_en : p.category;
  }

  function subCats() {
    var cats = [];
    var hasCat = lang === 'en';
    catalog.packs.forEach(function (p) {
      if (activeGroup !== 'all' && packGroup(p) !== activeGroup) return;
      var c = hasCat ? p.category_en : p.category;
      if (c && cats.indexOf(c) < 0) cats.push(c);
    });
    cats.sort(function (a, b) { return a.localeCompare(b, hasCat ? 'en' : 'zh'); });
    return cats;
  }

  function buildSubSelect() {
    var sel = $('category-select');
    var cats = subCats();
    sel.innerHTML = '';
    var all = document.createElement('option');
    all.value = '';
    all.textContent = t('subfilterAll') + ' (' + cats.length + ')';
    sel.appendChild(all);
    cats.forEach(function (c) {
      var o = document.createElement('option');
      o.value = c; o.textContent = subLabel(c);
      sel.appendChild(o);
    });
    sel.value = cats.indexOf(subCat) >= 0 ? subCat : '';
    subCat = sel.value;
    // 长列表（>5 项）给「搜索」自动补全入口，原生 select 隐藏兜底
    var ac = $('category-ac');
    ac.hidden = cats.length <= 5;
    if (!ac.hidden) {
      $('category-ac-input').value = '';
      renderSubAc('');
    }
  }

  function renderSubAc(q) {
    var list = $('category-ac-list');
    var cats = subCats();
    q = q.trim().toLowerCase();
    var hits = q ? cats.filter(function (c) {
      return subLabel(c).toLowerCase().indexOf(q) >= 0 || c.toLowerCase().indexOf(q) >= 0;
    }) : cats;
    list.innerHTML = '';
    if (!hits.length) {
      var none = document.createElement('div');
      none.className = 'ac-none'; none.textContent = t('subfilterNone');
      list.appendChild(none);
    }
    hits.forEach(function (c) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'ac-item'; b.textContent = subLabel(c);
      b.setAttribute('role', 'option');
      b.onmousedown = function (e) { e.preventDefault(); }; // 防止抢走输入框焦点导致 blur 提前收起
      b.onclick = function () { selectSubCat(c); };
      list.appendChild(b);
    });
  }

  function filteredPacks() {
    var terms = keyword.trim().toLowerCase().split(/\s+/).filter(Boolean);
    var packs = catalog.packs.filter(function (p) {
      if (activeGroup !== 'all' && packGroup(p) !== activeGroup) return false;
      if (subCat && p.category !== subCat) return false;
      if (!terms.length) return true;
      var hay = [p.id, p.title, p.title_en, p.category, p.category_en, p.country_code,
        p.desc, p.desc_en, p.group].join(' ').toLowerCase();
      return terms.every(function (term) { return hay.indexOf(term) >= 0; });
    });
    packs.sort(function (a, b) {
      var ga = GROUP_ORDER.indexOf(packGroup(a)), gb = GROUP_ORDER.indexOf(packGroup(b));
      if (ga !== gb) return ga - gb;
      // 国家/语言包按名字排，方便逐个找；其它按台数降序
      if (packGroup(a) === 'catCountry' || packGroup(a) === 'catLanguage') {
        return packCat(a).localeCompare(packCat(b), lang === 'en' ? 'en' : 'zh');
      }
      return (b.count || 0) - (a.count || 0);
    });
    return packs;
  }

  function render() {
    var grid = $('grid');
    var packs = filteredPacks();
    $('resultCount').textContent = packs.length + t('packs');
    grid.innerHTML = '';
    if (!packs.length) { grid.innerHTML = '<p class="empty">' + t('cat_none') + '</p>'; return; }
    var frag = document.createDocumentFragment();
    var lastGroup = '';
    packs.forEach(function (p) {
      var g = packGroup(p);
      if (g !== lastGroup) {
        lastGroup = g;
        var h = document.createElement('div');
        h.className = 'group-title';
        h.textContent = groupName(g) + ' · ' + packs.filter(function (x) { return packGroup(x) === g; }).length;
        frag.appendChild(h);
      }
      var isSub = p.kind === 'subtitle', isLic = p.kind === 'license';
      if (isSub || isLic) return; // 双保险：字幕/激活码不上商店
      var el = document.createElement('article');
      el.className = 'card' + (p.type === 'free' ? ' free' : '');
      el.innerHTML =
        '<div class="card-top">' +
          '<span class="cat"></span>' +
          ((isSub || isLic) ? '<span class="tag sub">' + t('tagSub') + '</span>' : '') +
          (p.commercial_sensitivity === 'high' ? '<span class="tag warn">' + t('tagHigh') + '</span>' : '') +
          '<span class="count"></span>' +
        '</div><h3></h3><p class="desc"></p>' +
        '<div class="card-bottom"><span class="price"></span><button class="btn" type="button"></button></div>';
      el.querySelector('.cat').textContent = packCat(p);
      var hrs = p.license_hours || 0;
      var licUnit = hrs >= 24 && hrs % 24 === 0 ? (hrs / 24) + ' ' + t('countLicenseDays') : hrs + ' ' + t('countLicense');
      var cnt = isLic ? licUnit : (p.count || 0) + ' ' + t(isSub ? 'countSub' : 'count');
      if (!isSub && !isLic && typeof p.lossless_count === 'number') cnt += ' · ' + t('lossless').replace('{n}', p.lossless_count);
      el.querySelector('.count').textContent = cnt;
      el.querySelector('h3').textContent = packTitle(p);
      el.querySelector('.desc').textContent = packDesc(p);
      var pr = el.querySelector('.price');
      pr.textContent = price(p);
      if (p.type === 'free') pr.className = 'price free';
      var btn = el.querySelector('button');
      btn.setAttribute('aria-label', packTitle(p));
      btn.onclick = function () { toggleCart(p.id); };
      syncAddButton(btn, p);
      frag.appendChild(el);
    });
    grid.appendChild(frag);
  }

  function syncAddButton(btn, p) {
    var has = cart.indexOf(p.id) >= 0;
    btn.textContent = has ? t('added') : (p.type === 'free' ? t('btnFree') : t('btnAdd'));
    btn.className = 'btn' + (has ? ' in-cart' : '') + (!has && p.type === 'free' ? ' primary' : '');
  }

  // ── 购物车 ──
  function loadCart() {
    try {
      var v = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
      return Array.isArray(v) ? v : [];
    } catch (e) { return []; }
  }
  function saveCart(update) {
    try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch (e) {}
    if (update !== false) renderCart();
  }
  function toggleCart(id) {
    var i = cart.indexOf(id);
    if (i >= 0) cart.splice(i, 1); else cart.push(id);
    saveCart();
    var p = byId[id];
    Array.prototype.forEach.call($('grid').querySelectorAll('.card'), function (card) {
      var btn = card.querySelector('button');
      if (btn && btn.getAttribute('aria-label') === (p && packTitle(p))) syncAddButton(btn, p);
    });
  }
  function cartTotal() {
    return cart.reduce(function (a, id) { var p = byId[id]; return a + (p ? Number(p.price_cny || 0) : 0); }, 0);
  }
  function renderCart() {
    var badge = $('cart-badge');
    badge.textContent = cart.length;
    badge.hidden = !cart.length;
    $('cart-bar').hidden = !cart.length;
    $('cart-bar-count').textContent = cart.length;
    $('cart-bar-total').textContent = amountText(cartTotal());
    $('cart-total').textContent = amountText(cartTotal());
    $('checkout-btn').disabled = !cart.length;
    var box = $('cart-items');
    box.innerHTML = '';
    if (!cart.length) {
      var empty = document.createElement('p');
      empty.className = 'cart-empty'; empty.textContent = t('cartEmpty');
      box.appendChild(empty); return;
    }
    cart.forEach(function (id) {
      var p = byId[id]; if (!p) return;
      var row = document.createElement('div'); row.className = 'cart-item';
      var main = document.createElement('div'); main.className = 'cart-item-main';
      var title = document.createElement('div'); title.className = 'cart-item-title'; title.textContent = packTitle(p);
      var sub = document.createElement('div'); sub.className = 'cart-item-sub';
      sub.textContent = packCat(p) + ' · ' + price(p);
      main.appendChild(title); main.appendChild(sub);
      var rm = document.createElement('button');
      rm.type = 'button'; rm.className = 'btn cart-item-remove'; rm.textContent = t('remove');
      rm.onclick = function () { toggleCart(id); };
      row.appendChild(main); row.appendChild(rm);
      box.appendChild(row);
    });
  }
  function openCart() { $('cart-panel').hidden = false; $('cart-scrim').hidden = false; }
  function closeCart() { $('cart-panel').hidden = true; $('cart-scrim').hidden = true; }

  // ── 下单 / 解锁 / 下载 ──
  function rememberOrder(id) {
    if (!id) return;
    recentOrders = recentOrders.filter(function (x) { return x !== id; });
    recentOrders.unshift(id);
    recentOrders = recentOrders.slice(0, 5);
    try { localStorage.setItem(ORDERS_KEY, JSON.stringify(recentOrders)); } catch (e) {}
    renderRecentOrders();
  }
  function loadRecentOrders() {
    try {
      var v = JSON.parse(localStorage.getItem(ORDERS_KEY) || '[]');
      recentOrders = Array.isArray(v) ? v.slice(0, 5) : [];
    } catch (e) { recentOrders = []; }
  }
  function renderRecentOrders() {
    var box = $('recent-orders'); box.innerHTML = '';
    recentOrders.forEach(function (id) {
      var b = document.createElement('button');
      b.type = 'button'; b.textContent = id;
      b.onclick = function () { $('lookup-order').value = id; lookupOrder(); };
      box.appendChild(b);
    });
  }

  function checkout() {
    if (!cart.length) return;
    var btn = $('checkout-btn');
    btn.disabled = true; btn.textContent = t('checkingOut');
    fetch(API + '/api/checkout', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ packIds: cart.slice(), payer: { locale: navigator.language || '' } }),
    }).then(function (r) { return r.json(); }).then(function (res) {
      btn.disabled = false; btn.textContent = t('checkout');
      if (res.status === 'not_configured' || !res.orderId) { showNotConfigured(res); return; }
      rememberOrder(res.orderId);
      cart = []; saveCart(); closeCart();
      if (res.status === 'pending') showPending(res); else showDownloads(res);
    }).catch(function (e) {
      btn.disabled = false; btn.textContent = t('checkout');
      alert(t('checkoutFail') + e);
    });
  }

  function stopPolling() { if (pollOrder._timer) { clearTimeout(pollOrder._timer); pollOrder._timer = null; } pollOrder._stopped = true; }
  var _pendingOrder = null;
  function showPending(res) {
    stopPolling();
    pollOrder._stopped = false; // 新订单重新启动轮询
    _pendingOrder = res.orderId || null;
    $('cart-bar').style.pointerEvents = 'none'; // 订单生成后锁定购物车，防误触改单
    var box = $('download-box'); box.hidden = false;
    $('dl-title').textContent = t('gatewayPending');
    $('dl-text').textContent = t('payScan').replace('{amt}', res.amount_cny != null ? res.amount_cny : '—');
    var qr = $('qr-box'); qr.hidden = false;
    var img = $('qr-img'); img.style.display = '';
    img.src = API + (res.qrUrl || '/wechat-pay-qr.png') + '?t=' + Date.now();
    $('qr-order-id').textContent = res.orderId || '';
    resetProofBox();
    $('dl-list').innerHTML = '';
    $('dl-hint').hidden = true;
    $('dl-note').textContent = t('polling');
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    pollOrder(res.orderId);
  }
  function pollOrder(orderId) {
    if (!orderId || pollOrder._stopped) return;
    pollOrder._timer = setTimeout(function () {
      fetch(API + '/api/order/status?orderId=' + encodeURIComponent(orderId))
        .then(function (r) { return r.json(); })
        .then(function (s) {
          if (!s.found) return;
          if (s.status === 'paid') showDownloads(s);
          else if (s.status === 'pending') pollOrder(orderId);
        })
        .catch(function () { pollOrder(orderId); });
    }, 5000);
  }

  function resetProofBox() {
    var f = $('proof-file'); if (f) f.value = '';
    var st = $('proof-status'); if (st) { st.style.display = 'none'; st.textContent = ''; }
    var b = $('proof-btn'); if (b) { b.disabled = false; b.textContent = t('proofUpload'); }
  }
  function uploadProof() {
    if (!_pendingOrder) return;
    var f = $('proof-file').files && $('proof-file').files[0];
    var st = $('proof-status'), btn = $('proof-btn');
    if (!f) { st.style.display = ''; st.textContent = t('proofUpload'); return; }
    var reader = new FileReader();
    reader.onload = function () {
      btn.disabled = true; btn.textContent = t('proofSubmitting');
      st.style.display = ''; st.textContent = '';
      fetch(API + '/api/order/proof?orderId=' + encodeURIComponent(_pendingOrder), {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: reader.result,
      }).then(function (r) { return r.json(); }).then(function (res) {
        if (res && res.unlocked) {
          showDownloads(res);
          if (res.auto) st.textContent = t('proofAuto');
        } else {
          st.style.display = '';
          st.textContent = (res && res.note) ? res.note : t('proofManual');
          btn.disabled = false;
        }
        btn.textContent = t('proofUpload');
      }).catch(function () {
        st.style.display = ''; st.textContent = t('proofFail');
        btn.disabled = false; btn.textContent = t('proofUpload');
      });
    };
    reader.readAsArrayBuffer(f);
  }

  function showDownloads(res) {
    stopPolling();
    var box = $('download-box'); box.hidden = false;
    $('qr-box').hidden = true;
    $('dl-title').textContent = t('dlGenerated');
    $('dl-text').textContent = t('order') + ' ' + (res.orderId || _pendingOrder || '—') +
      (res.amount_cny != null ? ' · ' + amountText(res.amount_cny) : '') +
      (res.gateway === 'manual' ? ' · ' + t('manualNote') : '');
    var downloads = (res.downloads || []).slice();
    var codes = (res.licenseCodes || []).slice();
    // 兼容旧服务端单数字段
    if (!downloads.length && res.downloadUrl) {
      var pid = (res.packIds && res.packIds[0]) || res.packId;
      downloads = [{ packId: pid, title: (byId[pid] && packTitle(byId[pid])) || pid, url: res.downloadUrl, kind: byId[pid] && byId[pid].kind }];
    }
    if (!codes.length && res.licenseCode) {
      var lid = (res.packIds && res.packIds[0]) || res.packId;
      codes = [{ packId: lid, title: (byId[lid] && packTitle(byId[lid])) || lid, code: res.licenseCode }];
    }
    var list = $('dl-list'); list.innerHTML = '';
    // 多包订单：优先给「合并包」链接，一次下载 + 一次导入即可
    if (res.bundleUrl && downloads.length >= 2) {
      var bRow = document.createElement('div'); bRow.className = 'dl-row dl-bundle';
      var bTitle = document.createElement('div'); bTitle.className = 'dl-row-title';
      bTitle.textContent = t('bundleTitle');
      var bLinks = document.createElement('div'); bLinks.className = 'dl-links';
      bLinks.appendChild(dlLink(res.bundleUrl + '?fmt=m3u8', t('bundleM3u'), true));
      bLinks.appendChild(dlLink(res.bundleUrl + '?fmt=json', t('bundleJson'), false));
      var bNote = document.createElement('p'); bNote.className = 'dl-bundle-note';
      bNote.textContent = t('bundleNote');
      bRow.appendChild(bTitle); bRow.appendChild(bLinks); bRow.appendChild(bNote);
      list.appendChild(bRow);
    }
    downloads.forEach(function (d) {
      var row = document.createElement('div'); row.className = 'dl-row';
      var title = document.createElement('div'); title.className = 'dl-row-title'; title.textContent = d.title || d.packId;
      var links = document.createElement('div'); links.className = 'dl-links';
      if (d.kind !== 'subtitle') links.appendChild(dlLink(d.url + '?fmt=m3u8', t('dlM3u'), true));
      links.appendChild(dlLink(d.url + '?fmt=json', t('dlJson'), false));
      row.appendChild(title); row.appendChild(links); list.appendChild(row);
    });
    codes.forEach(function (c) {
      var row = document.createElement('div'); row.className = 'dl-row';
      var title = document.createElement('div'); title.className = 'dl-row-title'; title.textContent = c.title || c.packId;
      var code = document.createElement('code'); code.className = 'dl-code'; code.textContent = c.code;
      var copy = document.createElement('button'); copy.type = 'button'; copy.className = 'btn'; copy.textContent = t('copy');
      copy.onclick = function () {
        if (navigator.clipboard) navigator.clipboard.writeText(c.code).then(function () {
          copy.textContent = t('copied'); setTimeout(function () { copy.textContent = t('copy'); }, 1600);
        });
      };
      row.appendChild(title); row.appendChild(code); row.appendChild(copy); list.appendChild(row);
    });
    $('dl-hint').hidden = !downloads.length;
    $('dl-note').textContent = res.note || '';
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function dlLink(url, label, primary) {
    var a = document.createElement('a');
    a.className = 'btn' + (primary ? ' primary' : '');
    a.href = API + url; a.download = ''; a.textContent = label;
    return a;
  }
  function showNotConfigured(res) {
    stopPolling();
    var box = $('download-box'); box.hidden = false;
    $('qr-box').hidden = true;
    $('dl-title').textContent = t('gatewayNotConfig');
    $('dl-text').textContent = res.note || '';
    $('dl-list').innerHTML = ''; $('dl-hint').hidden = true; $('dl-note').textContent = '';
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function lookupOrder() {
    var id = $('lookup-order').value.trim();
    if (!id) return;
    fetch(API + '/api/order/status?orderId=' + encodeURIComponent(id))
      .then(function (r) { return r.json(); }).then(function (s) {
        if (!s.found) { $('dl-note').textContent = t('lookupNone'); $('download-box').hidden = false; return; }
        rememberOrder(id);
        closeCart();
        if (s.status === 'paid') showDownloads(s); else showPending(s);
      }).catch(function () { $('dl-note').textContent = t('lookupNone'); });
  }

  // ── 事件 ──
  $('search').addEventListener('input', function (e) { keyword = e.target.value || ''; render(); syncFilterReset(); });
  $('category-select').addEventListener('change', function (e) {
    subCat = e.target.value;
    var ac = $('category-ac');
    if (!ac.hidden) { $('category-ac-input').value = ''; $('category-ac-list').innerHTML = ''; }
    render(); syncFilterReset();
  });
  // 全局兜底：焦点离开补全输入框后 → 收起列表（防遮挡点击）
  var _subAcWatch = setInterval(function () {
    var ae = document.activeElement;
    if (ae !== $('category-ac-input')) {
      var l = $('category-ac-list');
      if (l && l.children.length) l.innerHTML = '';
    }
  }, 250);
  $('filter-reset').onclick = resetFilters;
  $('category-ac-input').addEventListener('input', function () { renderSubAc(this.value); });
  $('category-ac-input').addEventListener('focus', function () { renderSubAc(this.value); });
  // 点选后 / 点别处：收起补全列表（blur 收起；延迟 150ms 清理，先让这次点击完成）
  function hideSubAc() {
    setTimeout(function () {
      if (document.activeElement !== $('category-ac-input')) $('category-ac-list').innerHTML = '';
    }, 150);
  }
  $('category-ac-input').addEventListener('blur', hideSubAc);
  // Esc：清空输入 + 收起列表
  $('category-ac-input').addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      this.value = '';
      renderSubAc('');
      $('category-ac-list').innerHTML = '';
      e.stopPropagation();
    }
  });
  $('cart-open').onclick = openCart;
  $('cart-bar-open').onclick = openCart;
  $('cart-close').onclick = closeCart;
  $('cart-scrim').onclick = closeCart;
  $('checkout-btn').onclick = checkout;
    $('back-to-shop').onclick = function () {
    stopPolling();
    $('download-box').hidden = true;
    $('cart-bar').style.pointerEvents = '';
    $('cart-panel').hidden = false; $('cart-scrim').hidden = false; // 结账前可再改选
    window.scrollTo({ top: 0, behavior: 'smooth' });
    renderCart();
  };
  $('lookup-btn').onclick = lookupOrder;
  $('lookup-order').addEventListener('keydown', function (e) { if (e.key === 'Enter') lookupOrder(); });
  $('proof-btn').onclick = function () { $('proof-file').click(); };
  $('proof-file').onchange = function () { if (this.files && this.files[0]) uploadProof(); };
  Array.prototype.forEach.call(document.querySelectorAll('#lang-toggle button'), function (b) {
    b.onclick = function () {
      lang = b.getAttribute('data-lang');
      Array.prototype.forEach.call(document.querySelectorAll('#lang-toggle button'), function (x) { x.classList.remove('active'); });
      b.classList.add('active');
      applyStatic(); buildChips(); buildSubSelect(); render(); renderCart();
    };
  });

  // ── 明暗主题切换 ──
  // 未手动选过时跟随系统（靠 CSS 的 prefers-color-scheme），点了才写 data-theme 覆盖，
  // 并存 localStorage；首帧套用逻辑在 index.html 的 <head> 内联脚本里（防闪）。
  (function initTheme() {
    var mql = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
    function systemIsLight() { return !!(mql && mql.matches); }
    function current() {
      return document.documentElement.getAttribute('data-theme') || (systemIsLight() ? 'light' : 'dark');
    }
    function paint() {
      var isLight = current() === 'light';
      var btn = $('theme-toggle');
      if (!btn) return;
      var icon = btn.querySelector('.theme-icon');
      if (icon) icon.textContent = isLight ? '☀️' : '🌙';
      btn.setAttribute('aria-label', isLight ? '切换到暗色主题' : '切换到浅色主题');
      btn.setAttribute('title', isLight ? '切换到暗色主题' : '切换到浅色主题');
      // 同步浏览器地址栏/顶栏配色，避免与页面撞色
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', isLight ? '#f4f5f8' : '#0d0f14');
    }
    var btn = $('theme-toggle');
    if (btn) {
      btn.onclick = function () {
        var next = current() === 'light' ? 'dark' : 'light';
        document.documentElement.setAttribute('data-theme', next);
        try { localStorage.setItem('rw-theme', next); } catch (e) {}
        paint();
      };
    }
    // 用户没手动选过时，系统切换主题要跟着变
    if (mql && mql.addEventListener) {
      mql.addEventListener('change', function () {
        var saved = null;
        try { saved = localStorage.getItem('rw-theme'); } catch (e) {}
        if (!saved) paint();
      });
    }
    paint();
  })();

  loadCart(); loadRecentOrders(); applyStatic();
  var initial = document.querySelector('#lang-toggle button[data-lang="' + lang + '"]');
  if (initial) {
    Array.prototype.forEach.call(document.querySelectorAll('#lang-toggle button'), function (x) { x.classList.remove('active'); });
    initial.classList.add('active');
  }
  renderCart(); renderRecentOrders(); load();
})();
