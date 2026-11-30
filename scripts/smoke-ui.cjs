/**
 * 照抄后 UI 冒烟测试（Playwright, CJS）
 * 验证核心目标：
 *   1) 不请求 breezeradio.com.cn / br-api（零外联目录）
 *   2) 无 JS 运行时错误
 *   3) 本地库可导入、LocalDB 适配层工作、station-data 走本地渲染
 *   4) IAP/登录入口已移除
 */
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');

const APP = 'http://localhost:8123/index.html';
const PACK = '/Users/mac/radio-workshop/shop/packages/news-talk.json';

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = [];
  const external = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('[console] ' + m.text().slice(0, 160)); });
  page.on('request', (r) => {
    const u = r.url();
    // 只统计真实外联到寰宇听风后端域名的请求（本地 localhost 埋点不算）
    if (/(breezeradio\.com\.cn|globalbreezeradio\.com)/i.test(u)) external.push(u);
  });

  console.log('=== 1) 打开首页 ===');
  await page.goto(APP, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  console.log('  title:', await page.title());

  console.log('=== 2) 外联 br-api 检查（应为空）===');
  console.log('  外联请求数:', external.length, external.slice(0, 3));

  console.log('=== 3) 关键全局是否就绪 ===');
  const globals = await page.evaluate(() => ({
    getApiUrl: typeof window.getApiUrl,
    apiUrl: typeof window.getApiUrl === 'function' ? window.getApiUrl() : null,
    LocalDB: typeof window.LocalDB,
    StationStore: typeof window.StationStore,
    Entitlement: typeof window.Entitlement,
    isVip: typeof window.Entitlement === 'object' ? window.Entitlement.isVip() : null,
    rwImportStations: typeof window.rwImportStations,
    Hls: typeof window.Hls,
    loadStations: typeof window.loadStations,
    authOverlayInDom: !!document.getElementById('brAuthOverlay'),
  }));
  console.log(' ', JSON.stringify(globals));

  console.log('=== 4) 导入电台包（news-talk.json, 18 台）===');
  const fs = require('fs');
  const packText = fs.readFileSync(PACK, 'utf8');
  const imp = await page.evaluate(async (txt) => {
    const res = await window.rwImportStations(txt, 'news-talk.json');
    const n = await window.LocalDB.count();
    const meta = await window.LocalDB.getMeta();
    const first = (await window.LocalDB.getAll())[0];
    return { res, count: n, meta, firstKeys: first ? Object.keys(first).slice(0, 12) : [] };
  }, packText);
  console.log('  导入结果:', JSON.stringify(imp.res), '| LocalDB count:', imp.count);
  console.log('  meta:', JSON.stringify(imp.meta));
  console.log('  首台字段:', imp.firstKeys);

  console.log('=== 5) 导入后主列表是否走本地渲染 ===');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  const rendered = await page.evaluate(() => {
    const cards = document.querySelectorAll('.station-item, .station-card, [id^="station-item"]');
    return { cardCount: cards.length, firstCardText: cards[0] ? cards[0].textContent.trim().slice(0, 60) : null };
  });
  console.log('  渲染卡片数:', rendered.cardCount, '| 首卡:', rendered.firstCardText);

  console.log('=== 6) JS 错误汇总 ===');
  console.log('  错误数:', errors.length, errors.slice(0, 8));

  await browser.close();
  const pass = external.length === 0 && errors.length === 0 && imp.count >= 18 && globals.LocalDB === 'object' && globals.isVip === true;
  console.log('\n=== 结论:', pass ? 'PASS ✅' : 'FAIL ❌', '===');
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error('SMOKE CRASH:', e); process.exit(2); });
