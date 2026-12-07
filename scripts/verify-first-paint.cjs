// 首屏分页 + 后台补全：数据层时序 + 首页渲染时序 + 渲染队列扩充
//
// 前置：node scripts/dev-server.js 8123（端口被占时用 RW_PORT=8124 node scripts/verify-first-paint.cjs）
// 跑法：node scripts/verify-first-paint.cjs
// 依赖：exports/radioworkshop-full-library.json
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');
const path = require('path');
const fs = require('fs');

const FILE = path.join(__dirname, '..', 'exports/radioworkshop-full-library.json');
const PORT = process.env.RW_PORT || 8123;
const BASE = 'http://localhost:' + PORT;
const pass = [], fail = [];
function ok(name, cond, extra) { (cond ? pass : fail).push(name + (extra ? ' → ' + extra : '')); }

(async () => {
  const b = await chromium.launch({ headless: true, executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox'] });
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  const errs = [], missing = [];
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 160)); });
  p.on('response', r => { if (r.status() === 404) missing.push(r.url().replace(BASE, '')); });
  await p.addInitScript(() => {
    try {
      localStorage.setItem('radioAudibleOnboarded', 'skip');
      localStorage.setItem('radioAudibleLangs', '[]');
      localStorage.setItem('brLoginSkipped', String(Date.now()));
    } catch (e) {}
    // 首屏采样：页面脚本一执行就开始盯，抓得到中间态（page 先到、全量后到）
    window.__rwMarks = { firstData: null, homeFirst: null, full: null };
    var iv = setInterval(function () {
      var m = window.__rwMarks;
      var n = 0;
      try { n = (window.stations || []).length; } catch (e) { n = 0; }
      if (n > 0 && !m.firstData) m.firstData = { ms: Math.round(performance.now()), n: n, hint: window.__rwListTotalHint || 0 };
      if (n > 46000 && !m.full) m.full = { ms: Math.round(performance.now()), n: n };
      if (!m.homeFirst) {
        var c = document.querySelectorAll('#pageHome .rec-card, #pageHome .recommend-card, .recommend-section .rec-card').length;
        if (c > 0) m.homeFirst = { ms: Math.round(performance.now()), c: c };
      }
      if (m.full && m.homeFirst) clearInterval(iv);
    }, 5);
  });

  // ── 准备：清库 → 导入全库（JSON，字段最全） ──
  await p.goto(BASE + '/index.html?skipOnboarding=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1500);
  await p.evaluate(() => window.LocalDB.clear());
  const text = fs.readFileSync(FILE, 'utf8');
  const tImp = Date.now();
  const imp = await p.evaluate(async t => await window.rwHandleImportText(t, 'full.json'), text);
  console.log('① 导入:', JSON.stringify(imp), (Date.now() - tImp) + 'ms');
  ok('导入成功', imp.added > 46000, String(imp.added));
  await p.evaluate(() => { try { document.getElementById('rwProgClose').click(); } catch (e) {} });
  await p.waitForTimeout(1200);

  // ── 存储层语义（IDB） ──
  const idb = await p.evaluate(async () => {
    const out = {};
    let t = performance.now();
    const p1 = await window.StationStore.page({ offset: 0, limit: 150 });
    out.pageMs = Math.round(performance.now() - t);
    out.pageLen = p1.length;
    out.pageKeys = Object.keys(p1[0]).length;
    const p2 = await window.StationStore.page({ offset: 100, limit: 50 });
    out.offsetOk = !!(p2[0] && p1[100] && p2[0].uuid === p1[100].uuid);
    const total = await window.StationStore.count();
    const tail = await window.StationStore.page({ offset: total - 5, limit: 50 });
    out.tailLen = tail.length;
    t = performance.now();
    const all = await window.StationStore.all({ lite: true });
    out.allLiteMs = Math.round(performance.now() - t);
    out.allLiteLen = all.length;
    out.allLiteKeys = Object.keys(all[0]).length;
    out.prefixOk = all.slice(0, 150).every((s, i) => s.url === p1[i].url);
    t = performance.now();
    const fullOne = await window.StationStore.get(p1[0].uuid);
    out.getMs = Math.round(performance.now() - t);
    out.fullKeys = Object.keys(fullOne).length;
    out.total = total;
    return out;
  });
  console.log('② 存储层:', JSON.stringify(idb));
  ok('page 返回 150 条', idb.pageLen === 150, idb.pageLen);
  ok('page 走投影列（少于全字段）', idb.pageKeys < idb.fullKeys, idb.pageKeys + ' vs ' + idb.fullKeys);
  ok('page offset 正确', idb.offsetOk === true);
  ok('page 尾部只返回剩余', idb.tailLen === 5, idb.tailLen);
  ok('首屏一页 = 全量前缀（同序）', idb.prefixOk === true);
  ok('page 首屏耗时 < 50ms', idb.pageMs < 50, idb.pageMs + 'ms');
  ok('get 仍返回全字段', idb.fullKeys > idb.pageKeys, idb.fullKeys);

  // ── 首屏时序：reload，量「数据首屏」与「首页可见内容」 ──
  const t0 = Date.now();
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window.__rwMarks && window.__rwMarks.full, { timeout: 30000 }).catch(() => {});
  await p.waitForTimeout(500);
  const marks = await p.evaluate(() => {
    const m = window.__rwMarks || {};
    const q = '#pageHome .rec-card, #pageHome .recommend-card, .recommend-section .rec-card';
    return {
      dataFirstMs: m.firstData ? m.firstData.ms : -1,
      len1: m.firstData ? m.firstData.n : 0,
      hint1: m.firstData ? m.firstData.hint : 0,
      homeFirstMs: m.homeFirst ? m.homeFirst.ms : -1,
      homeCards1: m.homeFirst ? m.homeFirst.c : 0,
      fullMs: m.full ? m.full.ms : -1,
      total: (window.stations || []).length,
      homeCards2: document.querySelectorAll(q).length,
      sections: document.querySelectorAll('.recommend-section').length,
    };
  });
  console.log('③ 首屏:', JSON.stringify(marks));
  ok('数据首屏 < 1.5s 且只有一页', marks.dataFirstMs >= 0 && marks.dataFirstMs < 1500 && marks.len1 <= 150,
    marks.dataFirstMs + 'ms / ' + marks.len1 + ' 条');
  ok('首屏总数提示 = 全库台数', marks.hint1 > 46000, String(marks.hint1));
  ok('首页内容在首屏就出现', marks.homeFirstMs >= 0 && marks.homeFirstMs < 2500, marks.homeFirstMs + 'ms / ' + marks.homeCards1 + ' 张');
  ok('全量到齐后首页重刷', marks.homeCards2 >= marks.homeCards1, marks.homeCards1 + ' → ' + marks.homeCards2);

  // ── 渲染队列扩充（模拟「首屏一页 → 全量到齐」） ──
  const exp = await p.evaluate(async () => {
    // 切到主列表（推荐页下 displayStations 会早返回，测不到分块渲染）
    try { await window.filterByLanguage('all', null); } catch (e) {}
    const all = window.LocalDB.getAllSync();
    if (!all.length) return { skip: '无缓存' };
    const first = all.slice(0, 150);
    window.__rwListTotalHint = all.length;
    window.BRState.setStations(first);
    window.displayStations(window.stations, true);
    const before = {
      stations: window.stations.length,
      cards: document.querySelectorAll('#stationList .station-item').length,
      sentinel: (document.querySelector('#stationList .rw-more') || {}).textContent || '',
      display: (document.querySelector('#stationList .rw-more') || {}).textContent ? 'sentinel' : 'none',
    };
    window.BRState.setStations(all);
    const did = window.__rwLocalListExpand(all);
    const after = {
      did,
      stations: window.stations.length,
      cards: document.querySelectorAll('#stationList .station-item').length,
      sentinel: (document.querySelector('#stationList .rw-more') || {}).textContent || '',
      hint: window.__rwListTotalHint,
    };
    // 扩充后继续加载：索引必须连续
    const btn = document.querySelector('#stationList .rw-more button');
    if (btn) btn.click();
    const nums = Array.from(document.querySelectorAll('#stationList .station-item'))
      .map(e => parseInt(e.id.replace('station-item-', ''), 10));
    const grow = { cards: nums.length, contiguous: nums.every((n, i) => n === i) };
    const last = nums[nums.length - 1];
    const st = window.stations[last];
    return { before, after, grow, lastUrl: st ? st.url : null, lastInAll: st ? all.some(s => s.url === st.url) : false };
  });
  console.log('④ 渲染队列扩充:', JSON.stringify(exp));
  if (!exp.skip) {
    ok('首屏只渲染一页', exp.before.stations <= 150 && exp.before.cards > 0, exp.before.stations + ' 条 / ' + exp.before.cards + ' 卡');
    ok('首屏哨兵显示全库总数', /46,9\d\d/.test(exp.before.sentinel), exp.before.sentinel.replace(/\s+/g, ' ').trim());
    ok('扩充成功且不重建已渲染 DOM', exp.after.did === true && exp.after.cards === exp.before.cards,
      exp.before.cards + ' → ' + exp.after.cards);
    ok('扩充后总数更新', /46,9\d\d/.test(exp.after.sentinel), exp.after.sentinel.replace(/\s+/g, ' ').trim());
    ok('扩充后继续加载索引连续', exp.grow.contiguous === true, exp.grow.cards + ' 卡');
    ok('追加的卡片能对应到全量库', exp.lastInAll === true, String(exp.lastUrl));
  }

  ok('零 JS 错误（忽略资源 404）', errs.filter(e => !/Failed to load resource/.test(e)).length === 0,
    errs.filter(e => !/Failed to load resource/.test(e)).slice(0, 3).join(' | '));
  if (missing.length) console.log('  资源 404:', Array.from(new Set(missing)).slice(0, 5).join(', '));

  await p.screenshot({ path: '/tmp/rw-firstpaint2.png' });
  console.log('\n通过 ' + pass.length + ' / ' + (pass.length + fail.length));
  pass.forEach(n => console.log('  ✓ ' + n));
  fail.forEach(n => console.log('  ✗ ' + n));
  await b.close();
  process.exit(fail.length ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
