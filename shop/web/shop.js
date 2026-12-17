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
  var activeGroup = 'all'; // 默认展示全部 179 个包（原先只显示精选 3 个，规模优势被隐藏）

  // 分批渲染：179 张卡一次性建 DOM 在手机上约 2 万像素高、首帧明显卡顿。
  // 首批 24 张，用户点「显示更多」每次 +24；切换筛选/搜索时重置回首批。
  var PAGE_SIZE = 24;
  var renderLimit = PAGE_SIZE;
  function renderFromTop() { renderLimit = PAGE_SIZE; render(); }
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
    heroTitle: {
      zh: '每一台都验过能出声的电台清单',
      en: 'Station lists where every single stream was proven to play'
    },
    heroSub: {
      zh: '服务器逐台探测后按国家、语言、场景整理成包。买断即永久更新，导入 App 就能听。',
      en: 'Each stream is probed server-side, then bundled by country, language and mood. Buy once, updated forever — import and listen.'
    },
    heroCta: { zh: '浏览 {n} 个电台包', en: 'Browse {n} packs' },
    heroCtaApp: { zh: '下载 App', en: 'Get the app' },
    heroStatPacks: { zh: '电台包', en: 'packs' },
    heroStatFrom: { zh: '起', en: 'from' },
    introSummary: {
      zh: 'M3U / JSON 清单文件，含台名、国家、语言、码率、台标。导入 App 即可听，也能直接拖进 VLC / Kodi。',
      en: 'M3U / JSON lists with name, country, language, bitrate and logo. Import into the app, or drag straight into VLC / Kodi.'
    },
    introMore: { zh: '详细说明与格式', en: 'Details and formats' },
    showMore: { zh: '显示更多（还有 {n} 个）', en: 'Show more ({n} left)' },
    allShown: { zh: '已显示全部 {n} 个包', en: 'All {n} packs shown' },
    introTitle: { zh: '按类型整理的电台清单', en: 'Radio lists, curated by type' },
    introDesc: {
      zh: '电台清单包是 M3U / JSON 文件（含台名/国家/语言/标签/码率/台标等元数据）。M3U 采用标准 IPTV 扩展属性（tvg-country / tvg-language / tvg-logo），除导入 App 外，也能直接拖进 VLC、Kodi、IPTVnator 播放。选好需要的包加入购物车，一次结算后逐个下载，在 App「我的 → 导入清单」导入即可收听。台目来自电台自身公开端点，非托管。',
      en: 'Station packs are M3U / JSON lists (name, country, language, tags, bitrate, logo...). The M3U files use standard IPTV attributes (tvg-country / tvg-language / tvg-logo), so they also open directly in VLC, Kodi or IPTVnator. Add packs to the cart, check out once, download each file and import under Me → Import Stations. Stations come from broadcasters’ own public endpoints, not hosted.'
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
    statStations: { zh: '实测可出声电台', en: 'playable stations' },
    statCountries: { zh: '国家 / 地区', en: 'countries / regions' },
    statFrom: { zh: '起售单价', en: 'starting price' },
    packs: { zh: ' 个包', en: ' packs' },
    cartTitle: { zh: '购物车', en: 'Cart' },
    cartItems: { zh: ' 个包', en: ' items' },
    cartEmpty: { zh: '购物车还是空的，挑几个包吧。', en: 'Your cart is empty. Pick a few packs.' },
    remove: { zh: '移除', en: 'Remove' },
    subtotal: { zh: '合计', en: 'Total' },
    checkout: { zh: '统一结账', en: 'Check out' },
    checkingOut: { zh: '正在下单…', en: 'Placing order…' },
    checkoutHint: { zh: '一次结算所有包；付款后逐个下载，免费包无需付款。', en: 'One payment for all packs; download each after unlocking. Free packs need no payment.' },
    optinLabel: { zh: '接收所购包的更新通知（可选）', en: 'Receive update notices for the packs I buy (optional)' },
    optinNote: {
      zh: '开启后，购买过的包有新增电台时会提醒你；随时可在 App「我的 → 包更新」中关闭。',
      en: 'When on, you’ll be told when your packs gain new stations. You can turn it off anytime in the app under Me → Pack updates.'
    },
    optinEnableBtn: { zh: '同意开通更新通知', en: 'Agree and enable notices' },
    optinEnabling: { zh: '正在开通…', en: 'Enabling…' },
    optinEnabled: { zh: '✅ 已开通，点击「发送到 App」即可接收提醒。', en: '✅ Enabled. Tap “Send to App” to start receiving notices.' },
    optinEnableFail: { zh: '开通失败，请稍后重试。', en: 'Could not enable — please try again later.' },
    optinOffShort: {
      zh: '未开启更新通知（不影响下载与永久免费更新）。',
      en: 'Update notices are off (downloads and free updates are unaffected).'
    },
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
    updPromise: {
      zh: '一次购买，永久免费更新：本页链接长期有效，每次下载都会拿到最新检测版本，无需再次付费。',
      en: 'Buy once, updated forever: these links never expire — every download fetches the latest verified version at no extra cost.'
    },
    updAt: { zh: '更新于 {d} · {n} 台', en: 'Updated {d} · {n} stations' },
    updCheck: { zh: '🔄 获取最新版本', en: '🔄 Get latest version' },
    updChecking: { zh: '正在检查更新…', en: 'Checking for updates…' },
    updDone: { zh: '已是最新版本（快照 {d}）。链接不变，重新下载即可。', en: 'Up to date (snapshot {d}). Same links — just download again.' },
    updFail: { zh: '暂时无法获取版本信息，稍后重试即可；下载链接本身仍然有效。', en: 'Version info unavailable right now; the download links still work.' },
    sendToApp: { zh: '📱 发送到 App', en: '📱 Send to App' },
    sendToAppHint: { zh: '已复制订单号。若 App 未自动打开，请打开电台工坊 →「我的」→「包更新」粘贴订单号绑定。', en: 'Order no. copied. If the app did not open, go to RadioWorkshop → Me → Pack updates and paste it there.' },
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
      zh: '安卓 App 装好后，在「我的 → 导入清单」导入你购买的包即可收听；免费包无需登录。',
      en: 'After installing the Android app, import your packs under Me → Import Stations to start listening; free packs need no login.'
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
    renderHeroStats();
    renderPricingTiers();
    // 已显示下载区时，切语言同步刷新「永久更新」条的文案
    var ub = $('upd-bar');
    if (ub && !ub.hidden && ub.dataset.order) renderUpdateBar(ub.dataset.order);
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
      renderHeroStats(); renderPricingTiers(); // 首屏数字与价目依赖 catalog
    })    .catch(function () {
      $('grid').innerHTML = '<p class="empty">' + t('cat_load_fail') + '</p>';
    });
  }

  // 首屏数字锚点兜底值：catalog.stats 缺失时使用离线快照
  var TRUST_FALLBACK = { snapshot: '2026-11-30', stations: 46992, countries: 218, lossless: 2336, languages: 139 };
  // 首屏数字锚点：台数 / 国家 / 包数 / 起价。包数与起价由 catalog 现算，不写死。
  function renderHeroStats() {
    var box = $('hero-stats');
    if (!box) return;
    var st = (catalog && catalog.stats) || TRUST_FALLBACK;
    var packs = (catalog && catalog.packs) || [];
    var prices = packs.map(function (p) { return Number(p.price_cny || 0); })
      .filter(function (n) { return n > 0; });
    var from = prices.length ? Math.min.apply(null, prices) : 0;
    function fmt(n) { return Number(n || 0).toLocaleString('en-US'); }
    var rows = [
      { v: fmt(st.stations), k: 'statStations' },
      { v: String(st.countries), k: 'statCountries' },
      { v: fmt(packs.length), k: 'heroStatPacks' },
      { v: '¥' + from, k: 'statFrom' },
    ];
    box.innerHTML = '';
    rows.forEach(function (r) {
      var d = document.createElement('div');
      d.className = 'hero-stat';
      d.innerHTML = '<b></b><i></i>';
      d.querySelector('b').textContent = r.v;
      d.querySelector('i').textContent = t(r.k);
      box.appendChild(d);
    });
    // 主按钮带上真实包数
    var cta = $('hero-cta');
    if (cta) cta.textContent = t('heroCta').replace('{n}', packs.length);
  }

  // 价目分档小卡：电台包底价 1 元（2026-12-08 用户定稿）
  var TIERS = [
    { zh: '全库', en: 'Full library', p: '¥99' },
    { zh: '2,000 台以上', en: '2,000+ stations', p: '¥10' },
    { zh: '500 台以上', en: '500+ stations', p: '¥5' },
    { zh: '< 500 台', en: '< 500 stations', p: '¥1' },
  ];
  function renderPricingTiers() {
    var box = $('pricing-tiers');
    if (!box) return;
    box.innerHTML = '';
    TIERS.forEach(function (x) {
      var d = document.createElement('div');
      d.className = 'tier';
      d.innerHTML = '<b></b><i></i>';
      d.querySelector('b').textContent = x.p;
      d.querySelector('i').textContent = lang === 'en' ? x.en : x.zh;
      box.appendChild(d);
    });
  }

  function resetFilters() {
    activeGroup = 'all'; subCat = ''; keyword = '';
    renderLimit = PAGE_SIZE;
    $('search').value = '';
    syncFilterReset();
    buildChips(); buildSubSelect(); render();
  }
  function syncFilterReset() {
    $('filter-reset').hidden = activeGroup === 'all' && !subCat && !keyword;
  }
  function selectSubCat(c) {
    subCat = c;
    $('category-select').value = c;
    var ac = $('category-ac');
    if (!ac.hidden) {
      $('category-ac-input').value = '';
      $('category-ac-list').innerHTML = '';
    }
    renderFromTop(); syncFilterReset();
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
        activeGroup = g.key; subCat = ''; buildChips(); buildSubSelect(); renderFromTop(); syncFilterReset();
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
    var all = filteredPacks();
    $('resultCount').textContent = all.length + t('packs');
    grid.innerHTML = '';

    var wrap = $('load-more-wrap');
    if (!all.length) {
      grid.innerHTML = '<p class="empty">' + t('cat_none') + '</p>';
      if (wrap) { wrap.hidden = true; wrap.innerHTML = ''; }
      return;
    }

    // 分批：只渲染前 renderLimit 个，其余由「显示更多」追加
    var packs = all.slice(0, renderLimit);
    var frag = document.createDocumentFragment();
    var lastGroup = '';
    packs.forEach(function (p) {
      var g = packGroup(p);
      if (g !== lastGroup) {
        lastGroup = g;
        var h = document.createElement('div');
        h.className = 'group-title';
        // 分组标题显示该组总数（不是当前已渲染数），避免分批时数字误导
        h.textContent = groupName(g) + ' · ' + all.filter(function (x) { return packGroup(x) === g; }).length;
        frag.appendChild(h);
      }
      var isSub = p.kind === 'subtitle', isLic = p.kind === 'license';
      if (isSub || isLic) return; // 双保险：字幕/激活码不上商店
      var el = document.createElement('article');
      el.className = 'card' + (p.type === 'free' ? ' free' : '');
      el.setAttribute('data-group', g);
      el.innerHTML =
        '<div class="card-top">' +
          '<span class="cat"></span>' +
          ((isSub || isLic) ? '<span class="tag sub">' + t('tagSub') + '</span>' : '') +
          (p.commercial_sensitivity === 'high' ? '<span class="tag warn">' + t('tagHigh') + '</span>' : '') +
        '</div>' +
        '<h3></h3>' +
        '<p class="desc"></p>' +
        '<div class="card-meta"></div>' +
        '<div class="card-bottom"><span class="price"></span><button class="btn" type="button"></button></div>';
      el.querySelector('.cat').textContent = packCat(p);
      el.querySelector('h3').textContent = packTitle(p);
      el.querySelector('.desc').textContent = packDesc(p);

      // 台数：卡片主视觉数字；无损台数单独做绿色徽标，不再挤在小字行里
      var meta = el.querySelector('.card-meta');
      var hrs = p.license_hours || 0;
      if (isLic) {
        var licUnit = hrs >= 24 && hrs % 24 === 0 ? (hrs / 24) + ' ' + t('countLicenseDays') : hrs + ' ' + t('countLicense');
        meta.innerHTML = '<span class="card-stations">' + licUnit + '</span>';
      } else {
        meta.innerHTML = '<span class="card-stations">' + Number(p.count || 0).toLocaleString('en-US') +
          '<span>' + t(isSub ? 'countSub' : 'count') + '</span></span>';
        if (typeof p.lossless_count === 'number' && p.lossless_count > 0) {
          var lb = document.createElement('span');
          lb.className = 'card-lossless';
          lb.textContent = t('lossless').replace('{n}', p.lossless_count);
          meta.appendChild(lb);
        }
      }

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

    // 加载更多 / 已全部显示
    if (wrap) {
      wrap.innerHTML = '';
      if (all.length > packs.length) {
        var left = all.length - packs.length;
        var more = document.createElement('button');
        more.type = 'button';
        more.className = 'btn';
        more.textContent = t('showMore').replace('{n}', left);
        more.onclick = function () {
          renderLimit += PAGE_SIZE;
          render();
          // 追加后把视口带回到新内容开头附近，避免用户以为没反应
          var cards = grid.querySelectorAll('.card');
          var target = cards[packs.length];
          if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        };
        wrap.appendChild(more);
        wrap.hidden = false;
      } else {
        var note = document.createElement('p');
        note.className = 'load-more-note';
        note.textContent = t('allShown').replace('{n}', all.length);
        wrap.appendChild(note);
        wrap.hidden = false;
      }
    }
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
    var optInEl = $('notify-optin');
    var notifyOptIn = !!(optInEl && optInEl.checked);
    btn.disabled = true; btn.textContent = t('checkingOut');
    fetch(API + '/api/checkout', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        packIds: cart.slice(),
        payer: { locale: navigator.language || '' },
        notifyOptIn: notifyOptIn,
      }),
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
      row.setAttribute('data-pack', d.packId || '');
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
    renderUpdateBar(res.orderId || _pendingOrder, res.notifyOptIn);
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ── 永久更新：版本信息条 + 「获取最新版本」 ──
  // 链接本身长期有效且总指向最新包文件，这里只负责把「更新于哪天 / 多少台」显示出来。
  function renderUpdateBar(orderId, notifyOptIn) {
    var bar = $('upd-bar');
    if (!bar) return;
    bar.innerHTML = '';
    if (!orderId) { bar.hidden = true; return; }
    bar.hidden = false;
    bar.dataset.order = orderId;
    // 记住授权状态，切语言重渲染时不丢
    if (typeof notifyOptIn === 'boolean') bar.dataset.optin = notifyOptIn ? '1' : '0';
    var p = document.createElement('p'); p.className = 'upd-promise'; p.textContent = t('updPromise');
    bar.appendChild(p);
    // 未授权更新通知：给出「同意开通」入口（不必跳去 App 才能改主意）
    if (bar.dataset.optin === '0') {
      var off = document.createElement('p'); off.className = 'upd-optin-off'; off.textContent = t('optinOffShort');
      bar.appendChild(off);
      var optBtn = document.createElement('button');
      optBtn.type = 'button'; optBtn.className = 'btn optin-enable'; optBtn.textContent = t('optinEnableBtn');
      var optSt = document.createElement('span'); optSt.className = 'hint';
      optBtn.onclick = function () {
        optBtn.disabled = true;
        optSt.textContent = t('optinEnabling');
        // 买家在此点击即为主动同意，服务端记录 source=app（与 App 内开通同一条链路）
        fetch(API + '/api/app/optin', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId: orderId, consent: true }),
        }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
          if (!j || !j.ok) { optBtn.disabled = false; optSt.textContent = t('optinEnableFail'); return; }
          renderUpdateBar(orderId, true);
          var st2 = bar.querySelector('.hint');
          if (st2) st2.textContent = t('optinEnabled');
          paintPackVersions(j);
        }).catch(function () {
          optBtn.disabled = false; optSt.textContent = t('optinEnableFail');
        });
      };
      bar.appendChild(optBtn); bar.appendChild(optSt);
    }
    var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn'; btn.textContent = t('updCheck');
    var st = document.createElement('span'); st.className = 'hint';
    btn.onclick = function () {
      btn.disabled = true; st.textContent = t('updChecking');
      fetchPackVersions(orderId).then(function (r) {
        if (!r) { st.textContent = t('updFail'); return; }
        paintPackVersions(r);
        st.textContent = t('updDone').replace('{d}', r.snapshot || '—');
      }).catch(function () { st.textContent = t('updFail'); })
        .then(function () { btn.disabled = false; });
    };
    bar.appendChild(p); bar.appendChild(btn); bar.appendChild(st);

    // 「发送到 App」：深链拉起电台工坊并带上订单号；不成功则复制订单号供手动粘贴
    var sendBtn = document.createElement('button');
    sendBtn.type = 'button'; sendBtn.className = 'btn'; sendBtn.textContent = t('sendToApp');
    sendBtn.onclick = function () {
      var deep = 'radioworkshop://bind?order=' + encodeURIComponent(orderId);
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(orderId).catch(function () {});
        }
      } catch (e) {}
      st.textContent = t('sendToAppHint');
      // 深链尝试：App 已装则被拉起；未装则本页无变化，靠上面的文案兜底
      try { window.location.href = deep; } catch (e) {}
    };
    bar.appendChild(sendBtn);
    fetchPackVersions(orderId).then(paintPackVersions).catch(function () {});
  }
  function fetchPackVersions(orderId) {
    return fetch(API + '/api/order/packs?orderId=' + encodeURIComponent(orderId))
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { return (j && j.found) ? j : null; });
  }
  function paintPackVersions(data) {
    if (!data || !data.packs) return;
    var fmtDate = function (iso) {
      if (!iso) return '—';
      var d = new Date(iso);
      if (isNaN(d.getTime())) return '—';
      return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
    };
    data.packs.forEach(function (p) {
      var row = document.querySelector('#dl-list .dl-row[data-pack="' + p.packId + '"]');
      if (!row) return;
      var line = row.querySelector('.dl-upd');
      if (!line) { line = document.createElement('div'); line.className = 'dl-upd'; row.appendChild(line); }
      var txt = t('updAt').replace('{d}', fmtDate(p.updated_at))
        .replace('{n}', p.count != null ? Number(p.count).toLocaleString('en-US') : '—');
      line.textContent = txt;
    });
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
  $('search').addEventListener('input', function (e) { keyword = e.target.value || ''; renderFromTop(); syncFilterReset(); });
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
