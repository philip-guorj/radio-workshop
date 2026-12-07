// explore-tile-smoke.cjs
// 电台工坊「探索」页磁贴墙 / 下钻 / 列表 chips / 筛选栏 端到端冒烟
// 合成测试库（自包含，不依赖真实数据包）：
//   美国 4 个州 × 6 = 24 台（english / news,talk,music）
//   中国 2 个州 × 5 = 10 台（chinese / news,general）
//   英国 1 个州 × 5 =  5 台（english / news,sports）
// 运行：node scripts/explore-tile-smoke.cjs    （需 dev server 监听 127.0.0.1:8124）
'use strict';
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');
const APP = 'http://127.0.0.1:8124/index.html?skipOnboarding=1';

function buildSyntheticPack() {
  const st = [];
  let i = 0;
  const mk = (name, country, cc, state, lang, tags) => ({
    name, url: 'https://example.com/' + i, country, countrycode: cc,
    state: state || '', language: lang, tags, source: 'import'
  });
  const US = [['California', 6], ['Texas', 6], ['New York', 6], ['Florida', 6]];
  US.forEach(([stateName, n]) => {
    for (let k = 0; k < n; k++) { i++; st.push(mk('US Station ' + i + ' (' + stateName + ')', 'United States', 'US', stateName, 'english', 'news,talk,music')); }
  });
  [['Guangdong', 5], ['Shanghai', 5]].forEach(([stateName, n]) => {
    for (let k = 0; k < n; k++) { i++; st.push(mk('CN Station ' + i + ' (' + stateName + ')', 'China', 'CN', stateName, 'chinese', 'news,general')); }
  });
  for (let k = 0; k < 5; k++) { i++; st.push(mk('GB Station ' + i, 'United Kingdom', 'GB', 'England', 'english', 'news,sports')); }
  return JSON.stringify({ source: 'verify', stations: st });
}

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok });
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail ? ' — ' + detail : ''));
}

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));

  await page.goto(APP, { waitUntil: 'commit', timeout: 20000 });
  await page.waitForFunction(() => {
    const m = document.querySelector('main');
    return m && m.innerHTML.length > 500;
  }, { timeout: 30000 });

  // 导入合成库
  const pack = buildSyntheticPack();
  await page.evaluate(async (txt) => {
    try { await window.rwImportStations(txt, 'verify-pack.json'); }
    catch (e) { console.log('IMPORT ERR: ' + e.message); }
  }, pack);
  await page.waitForTimeout(3500);

  await page.evaluate(() => { if (typeof window.switchPage === 'function') window.switchPage('explore'); });
  await page.waitForFunction(() => document.getElementById('exploreTiles') !== null, { timeout: 10000 });
  await page.waitForTimeout(1800);

  const qCount = (sel) => page.evaluate((s) => document.querySelectorAll(s).length, sel);
  const drillHidden = () => page.evaluate(() => {
    const d = document.getElementById('exploreDrill');
    return d ? d.hidden : null;
  });
  const wallVisible = () => page.evaluate(() => {
    const w = document.getElementById('exploreTiles');
    return w ? (w.style.display !== 'none') : null;
  });
  const resultsText = () => page.evaluate(() => {
    const r = document.getElementById('exploreResults');
    return r ? r.innerText.split('\n')[0] : '';
  });
  const drillText = () => page.evaluate(() => {
    const d = document.getElementById('exploreDrill');
    return d && !d.hidden ? d.innerText.replace(/\n/g, ' | ') : '';
  });
  const chipOnclicks = () => page.evaluate(() =>
    Array.from(document.querySelectorAll('#exploreDrill .explore-chip-active')).map(b => b.getAttribute('onclick') || '')
  );

  // ① 磁贴墙：三分段 + 三网格有 tile + 下钻区隐藏
  const catTiles = await qCount('#exploreTilesCat .explore-tile');
  const contTiles = await qCount('#exploreTilesContinent .explore-tile');
  const langTiles = await qCount('#exploreTilesLang .explore-tile');
  const segVisible = await page.evaluate(() => {
    const segs = Array.from(document.querySelectorAll('#exploreSeg .explore-seg-btn')).map(b => b.style.display !== 'none');
    return segs;
  });
  check('① wall: 三分段按钮可见', segVisible.length === 3 && segVisible.every(Boolean), 'segs=' + segVisible.length);
  check('① wall: cat/continent/lang tiles ≥1', catTiles >= 1 && contTiles >= 1 && langTiles >= 1,
    `cat=${catTiles} cont=${contTiles} lang=${langTiles}`);
  check('① drill hidden on entry', (await drillHidden()) === true);
  check('① wall visible on entry', (await wallVisible()) === true);

  // ② 大洲磁贴 → 国家下钻（北美洲 → 美国 tile）
  await page.evaluate(() => {
    const tiles = Array.from(document.querySelectorAll('#exploreTilesContinent .explore-tile'));
    (tiles.find(b => /北美|North/i.test(b.innerText)) || tiles[0]).click();
  });
  await page.waitForTimeout(800);
  const natDrillText = await drillText();
  const hasUSTile = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#countryTiles .country-tile')).some(b =>
      (b.getAttribute('onclick') || '').includes("_rwExploreCountryPick('US'"))
  );
  check('② continent → countries drill', (await drillHidden()) === false && /美国|United States/.test(natDrillText), natDrillText.slice(0, 120));
  check('② countries drill contains US tile', hasUSTile);

  // ③ 返回磁贴墙
  await page.evaluate(() => { const b = document.querySelector('#exploreDrill .explore-chip-back'); if (b) b.click(); });
  await page.waitForTimeout(700);
  check('③ back → wall', (await drillHidden()) === true && (await wallVisible()) === true);

  // ④ 美国 → 省州下钻（全国 + 4 州）
  await page.evaluate(() => {
    const tiles = Array.from(document.querySelectorAll('#exploreTilesContinent .explore-tile'));
    (tiles.find(b => /北美|North/i.test(b.innerText)) || tiles[0]).click();
  });
  await page.waitForTimeout(800);
  await page.evaluate(() => {
    const tile = Array.from(document.querySelectorAll('#countryTiles .country-tile')).find(b =>
      (b.getAttribute('onclick') || '').includes("_rwExploreCountryPick('US'"));
    if (tile) tile.click();
  });
  await page.waitForTimeout(800);
  const stateTiles = await qCount('#stateTiles .country-tile');
  const statesDrillTitle = await page.evaluate(() => {
    const t = document.querySelector('#exploreDrill .explore-drill-title');
    return t ? t.innerText : '';
  });
  check('④ US → states drill (全国 + 4 州)', stateTiles === 5 && /美国|United States/.test(statesDrillTitle),
    `stateTiles=${stateTiles} title=${statesDrillTitle}`);

  // ⑤ 加州 → 列表 + chips + 搜索结果
  await page.evaluate(() => {
    const tile = Array.from(document.querySelectorAll('#stateTiles .country-tile')).find(b =>
      (b.getAttribute('onclick') || '').includes('California'));
    if (tile) tile.click();
  });
  await page.waitForTimeout(1000);
  const listChips = await chipOnclicks();
  const listResults = await resultsText();
  check('⑤ state pick → list (country + state chips)',
    listChips.some(o => o.includes("'country'")) && listChips.some(o => o.includes("'state'")),
    listChips.join(' | '));
  check('⑤ results: 共 6 台符合条件', /共\s*6\s*台/.test(listResults), listResults);

  // ⑥ 摘除国家 chip → 无残留筛选 → 回磁贴墙
  await page.evaluate(() => {
    const chip = Array.from(document.querySelectorAll('#exploreDrill .explore-chip-active')).find(b =>
      (b.getAttribute('onclick') || '').includes("_rwExploreChipClear('country')"));
    if (chip) chip.click();
  });
  await page.waitForTimeout(800);
  const afterChipClearDrillHidden = await drillHidden();
  check('⑥ country chip clear → wall', afterChipClearDrillHidden === true && (await wallVisible()) === true);

  // ⑦ 重置 → 墙可见 + 下钻隐藏 + 结果清空
  await page.evaluate(() => { const b = document.getElementById('exploreResetBtn'); if (b) b.click(); });
  await page.waitForTimeout(600);
  check('⑦ reset → wall + empty results',
    (await wallVisible()) === true && (await drillHidden()) === true && !/共\s*\d+\s*台/.test(await resultsText()));

  // ⑧ 筛选栏国家选择 → 列表 + chip + 共 24 台
  await page.evaluate(() => { const b = document.getElementById('explorecountryBtn'); if (b) b.click(); });
  await page.waitForTimeout(600);
  await page.evaluate(() => {
    const item = Array.from(document.querySelectorAll('#exploreFilterList_country .explore-picker-item')).find(b =>
      (b.getAttribute('onclick') || '').includes("'country', 'US'"));
    if (item) item.click();
  });
  await page.waitForTimeout(1000);
  const filterChips = await chipOnclicks();
  const filterResults = await resultsText();
  check('⑧ filter bar country → list + chip',
    filterChips.some(o => o.includes("'country'")) && (await drillHidden()) === false,
    filterChips.join(' | '));
  check('⑧ filter bar country → 共 24 台符合条件', /共\s*24\s*台/.test(filterResults), filterResults);

  // 全局无 pageerror
  check('global: zero pageerrors', errors.length === 0, errors.join(' | ').slice(0, 300));

  await browser.close();
  const pass = checks.filter(c => c.ok).length;
  console.log(`\n${pass}/${checks.length} checks PASS`);
  process.exit(pass === checks.length ? 0 : 1);
})().catch(e => {
  console.error('FATAL:', e);
  process.exit(1);
});
