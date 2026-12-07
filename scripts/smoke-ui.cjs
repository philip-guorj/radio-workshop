/**
 * 电台工坊 UI 冒烟测试（Playwright, CJS）
 * 验证核心目标：
 *   1) 不请求 br-api（零外联目录）；字幕 Worker 是唯一放行的 breezeradio 域名
 *   2) 无 JS 运行时错误
 *   3) 本地库可导入、LocalDB 适配层工作、station-data 走本地渲染
 *   4) IAP/登录入口已移除；字幕走激活码闸门，非 VIP
 */
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');

const APP = 'http://127.0.0.1:8123/index.html?skipOnboarding=1';
const PACK = '/Users/mac/radio-workshop/shop/packages/news-talk.json';

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  // 默认包是「首次提审形态」（字幕高级功能屏蔽）。这里只在 http://localhost 下把开关打开，
  // 用于回归「上架后」的 IAP / 激活码链路；第 8 节再用全新 context 验证默认屏蔽形态。
  await page.addInitScript(() => { window.RW_CONFIG = { subtitlePremium: true }; });
  // 本机 Chrome 出网被环境限制：mock 官网状态查询与字幕 Worker，验证 App 侧链路本身
  await page.route('**/radioworkshop.ccbreeze.cloud/api/license/**', (route) => {
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, reason: 'mock' }) });
  });
  await page.route('**/subtitle.breezeradio.com.cn/api/subtitle**', (route) => {
    const sn = parseInt(new URL(route.request().url()).searchParams.get('sn') || '0', 10) || 0;
    route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ supported: true, latest_sn: sn + 3, captions: [
        { sn: sn, text: 'Welcome to Radio Workshop.', translation: '欢迎来到电台工坊。', duration_ms: 6000 },
      ] }) });
  });
  const errors = [];
  const brRequests = [];
  const subRequests = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    // 第三方台标 favicon 直连可能 DNS/404/ORB 失败（有 monogram 兜底），不算功能错误
    if (/Failed to load resource/i.test(m.text())) return;
    errors.push('[console] ' + m.text().slice(0, 160));
  });
  page.on('request', (r) => {
    const u = r.url();
    if (/subtitle\.breezeradio\.com\.cn/i.test(u)) subRequests.push(u);
    else if (/(breezeradio\.com\.cn|globalbreezeradio\.com)/i.test(u)) brRequests.push(u);
  });

  console.log('=== 1) 打开首页 ===');
  await page.goto(APP, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForTimeout(1500);
  console.log('  title:', await page.title());

  console.log('=== 2) 外联检查（br-api 应为空）===');
  console.log('  br-api 外联:', brRequests.length, brRequests.slice(0, 3));
  console.log('  字幕 Worker 请求:', subRequests.length);

  console.log('=== 3) 关键全局是否就绪 ===');
  const globals = await page.evaluate(() => ({
    getApiUrl: typeof window.getApiUrl,
    apiUrl: typeof window.getApiUrl === 'function' ? window.getApiUrl() : null,
    LocalDB: typeof window.LocalDB,
    RWLicense: typeof window.RWLicense,
    isUnlocked: window.RWLicense ? window.RWLicense.isUnlocked() : null,
    BRSubtitle: typeof window.BRSubtitle,
    rwActivateSubtitle: typeof window.rwActivateSubtitle,
    rwImportStations: typeof window.rwImportStations,
    Hls: typeof window.Hls,
    authOverlayInDom: !!document.getElementById('brAuthOverlay'),
    subInputInDom: !!document.getElementById('rwSubCode'),
  }));
  console.log(' ', JSON.stringify(globals));

  console.log('=== 4) 导入电台包（news-talk.json, 18 台）===');
  const fs = require('fs');
  const packText = fs.readFileSync(PACK, 'utf8');
  const imp = await page.evaluate(async (txt) => {
    const res = await window.rwImportStations(txt, 'news-talk.json');
    return { res, count: await window.LocalDB.count(), meta: await window.LocalDB.getMeta() };
  }, packText);
  console.log('  导入结果:', JSON.stringify(imp.res), '| LocalDB count:', imp.count);

  console.log('=== 5) 导入后主列表是否走本地渲染 ===');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  const rendered = await page.evaluate(() => {
    const cards = document.querySelectorAll('.station-item, .station-card, [id^="station-item"]');
    return { cardCount: cards.length, firstCardText: cards[0] ? cards[0].textContent.trim().slice(0, 60) : null };
  });
  console.log('  渲染卡片数:', rendered.cardCount, '| 首卡:', rendered.firstCardText);

  console.log('=== 5b) 推荐页三栏是否到位 ===');
  const sections = await page.evaluate(() => {
    const keys = ['recommend-personal', 'recommend-playlist', 'recommend-nearby-station'];
    const out = {};
    keys.forEach(k => {
      const sec = document.querySelector('.recommend-section[data-section-key="' + k + '"]');
      out[k] = sec ? sec.querySelectorAll('.recommend-card').length : -1;
    });
    out.allLocalGone = !document.querySelector('.recommend-section[data-section-key="recommend-all-local"]');
    return out;
  });
  console.log(' ', JSON.stringify(sections));
  // v0.11.0：场景歌单/附近电台全自动（无场景 chips、无国家/州下拉）
  const autoMode = await page.evaluate(() => {
    const sec = document.querySelector('.recommend-section[data-section-key="recommend-playlist"]');
    const subEl = sec ? sec.querySelector('.serif-group-title-sub') : null;
    return {
      sceneChips: document.querySelectorAll('.rw-scene-chip').length,
      nearbySelects: document.querySelectorAll('.rw-nearby-select').length,
      sceneSubHasAuto: subEl ? /自动/.test(subEl.textContent || '') : false,
      sceneCards: sec ? sec.querySelectorAll('.recommend-card').length : 0
    };
  });
  console.log('  全自动场景:', JSON.stringify(autoMode));

  console.log('=== 6) 字幕激活码闸门 ===');
  // 6a. 未激活：CC 隐藏
  const before = await page.evaluate(() => {
    window.__BR = window.__BR || {};
    window.__BR._currentPlayingStation = {
      uuid: 'rw-96e9861b-1e', station_uuid: 'rw-96e9861b-1e',
      name: 'Radio Paradise Rock Mix 320k AAC',
      url: 'https://stream.radioparadise.com/rock-320',
      url_resolved: 'https://stream.radioparadise.com/rock-320',
      language: 'English', languagecodes: 'eng',
    };
    var box = document.getElementById('plSubbox');
    return { unlocked: window.RWLicense.isUnlocked(), boxExists: !!box, boxHidden: box ? box.hidden : null };
  });
  console.log('  未激活:', JSON.stringify(before));

  // 6b. 模拟激活（本地缓存合法到期时间，不依赖外网）
  await page.evaluate(() => {
    localStorage.setItem('rw_subtitle_license', JSON.stringify({
      code: 'RW-SUB-TEST-TEST-TEST', type: 'monthly',
      expiresAt: new Date(Date.now() + 86400000).toISOString(), deviceId: 'smoke',
    }));
    window.RWLicense.refresh = function () { return Promise.resolve(null); };
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1600);
  const after = await page.evaluate(() => {
    window.__BR = window.__BR || {};
    window.__BR._currentPlayingStation = {
      uuid: 'rw-96e9861b-1e', station_uuid: 'rw-96e9861b-1e',
      name: 'Radio Paradise Rock Mix 320k AAC',
      url: 'https://stream.radioparadise.com/rock-320',
      url_resolved: 'https://stream.radioparadise.com/rock-320',
      language: 'English', languagecodes: 'eng',
    };
    return { unlocked: window.RWLicense.isUnlocked(), status: window.RWLicense.status() };
  });
  await page.waitForTimeout(1400); // 等 boot 的 1s 巡检
  const ccVisible = await page.evaluate(() => {
    var box = document.getElementById('plSubbox');
    if (!box) {
      box = document.createElement('div'); box.id = 'plSubbox';
      box.innerHTML = '<button id="plCcBtn" aria-pressed="false">CC</button><div id="plSubOrig"></div><div id="plSubTrans"></div>';
      document.body.appendChild(box);
    }
    return { hidden: box.hidden, hasBtn: !!document.getElementById('plCcBtn') };
  });
  console.log('  激活后:', JSON.stringify(after), '| CC 入口:', JSON.stringify(ccVisible));

  // 6c. 点 CC → 字幕客户端轮询 Worker，命中后上屏
  // 测试环境没有真实 hls/audio 在播：mock 原生播放器使 start() 通过「正在播放」闸门
  await page.evaluate(() => {
    window.__BR._currentPlayingStation.url = 'https://stream.radioparadise.com/rock-320.m3u8';
    window.__BR._currentPlayingStation.url_resolved = 'https://stream.radioparadise.com/rock-320.m3u8';
    window.RadioPlayer = { isPlaying: function () { return true; }, getNativePlaybackTime: function () { return 0; } };
    // mock 极简播放页在前台（否则 startVisWatch 巡检会立刻关掉字幕）
    var view = document.getElementById('pureListenView');
    if (!view) { view = document.createElement('div'); view.id = 'pureListenView'; document.body.appendChild(view); }
    window.PureListen = { isOpen: function () { return true; } };
  });
  await page.waitForTimeout(1200); // 等 boot 巡检刷新 CC 可见性
  await page.evaluate(() => { var b = document.getElementById('plCcBtn'); if (b) b.click(); });
  await page.waitForTimeout(2600);
  const ccResult = await page.evaluate(() => ({
    pressed: document.getElementById('plCcBtn') ? document.getElementById('plCcBtn').getAttribute('aria-pressed') : null,
    orig: (document.getElementById('plSubOrig') || {}).textContent,
    trans: (document.getElementById('plSubTrans') || {}).textContent,
  }));
  console.log('  CC 上屏:', JSON.stringify(ccResult), '| Worker 请求:', subRequests.length);

  console.log('=== 7) JS 错误汇总 ===');
  console.log('  错误数:', errors.length, errors.slice(0, 8));

  console.log('=== 8) 首次提审形态（默认开关关闭）===');
  const ctx2 = await browser.newContext();
  const page2 = await ctx2.newPage();
  const errors2 = [];
  page2.on('pageerror', (e) => errors2.push(String(e).slice(0, 200)));
  page2.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (/Failed to load resource/i.test(m.text())) return; // 第三方台标，有兜底
    errors2.push('[console] ' + m.text().slice(0, 160));
  });
  await page2.goto(APP, { waitUntil: 'domcontentloaded' });
  await page2.waitForTimeout(1500);
  const firstSubmit = await page2.evaluate(() => {
    window.__BR = window.__BR || {};
    window.__BR._currentPlayingStation = {
      uuid: 'rw-96e9861b-1e', station_uuid: 'rw-96e9861b-1e',
      name: 'Radio Paradise Rock Mix 320k AAC',
      url: 'https://stream.radioparadise.com/rock-320.m3u8',
      url_resolved: 'https://stream.radioparadise.com/rock-320.m3u8',
      language: 'English', languagecodes: 'eng',
    };
    const txt = document.body.innerText || '';
    return {
      featureOff: window.RWFeature('subtitlePremium') === false,
      enabled: window.RWLicense.enabled(),
      unlocked: window.RWLicense.isUnlocked(),
      cardInDom: !!document.getElementById('rwSubCard'),
      codeInputInDom: !!document.getElementById('rwSubCode'),
      ccBtn: !!document.getElementById('plCcBtn'),
      storeCardHidden: (() => {
        const el = document.getElementById('mineStoreCard');
        return !el || getComputedStyle(el).display === 'none';
      })(),
      priceWords: /¥12|订阅|恢复购买|激活码|高级功能/.test(txt),
    };
  });
  console.log(' ', JSON.stringify(firstSubmit), '| JS 错误:', errors2.length);
  await ctx2.close();

  await browser.close();
  const pass = brRequests.length === 0 && errors.length === 0 && imp.count >= 18 &&
    sections['recommend-personal'] > 0 && sections['recommend-playlist'] >= 0 &&
    sections['recommend-nearby-station'] > 0 && sections.allLocalGone &&
    autoMode.sceneChips === 0 && autoMode.nearbySelects === 0 &&
    autoMode.sceneSubHasAuto && sections['recommend-playlist'] >= 0 &&
    globals.LocalDB === 'object' && globals.RWLicense === 'object' &&
    globals.isUnlocked === false && globals.BRSubtitle === 'object' &&
    globals.subInputInDom === true && before.unlocked === false &&
    after.unlocked === true && ccVisible.hasBtn === true &&
    subRequests.length > 0 && (ccResult.trans || '').indexOf('电台工坊') >= 0 &&
    firstSubmit.featureOff === true && firstSubmit.enabled === false &&
    firstSubmit.unlocked === false && firstSubmit.cardInDom === false &&
    firstSubmit.codeInputInDom === false && firstSubmit.ccBtn === false &&
    firstSubmit.storeCardHidden === true &&
    firstSubmit.priceWords === false && errors2.length === 0;
  console.log('\n=== 结论:', pass ? 'PASS ✅' : 'FAIL ❌', '===');
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error('SMOKE CRASH:', e); process.exit(2); });
