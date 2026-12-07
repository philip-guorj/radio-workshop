/**
 * 全库导入验证（Playwright, CJS）
 *
 * 覆盖：
 *   1) 4.7 万台清单导入耗时 + 进度浮层（阶段/百分比/速率）
 *   2) 中途取消：只写入已提交的批次，浮层显示「已取消导入」
 *   3) 小清单（3 台）不闪浮层
 *   4) 主列表分块渲染：首屏 60 条 + 「继续加载」哨兵，不一次塞 4.7 万个节点
 *   5) count() 走 COUNT 查询而非整表读取
 *
 * 前置：node scripts/dev-server.js 8123
 * 用法：node scripts/verify-full-import.cjs [清单文件]
 */
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');
const fs = require('fs');

const PORT = process.env.RW_PORT || 8123;
const APP = 'http://localhost:' + PORT + '/index.html?skipOnboarding=1';
const FILE = process.argv[2] || '/Users/mac/radio-workshop/exports/radioworkshop-full-library.m3u8';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name + (extra ? ' — ' + extra : '')); }
  else { fail++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}

(async () => {
  if (!fs.existsSync(FILE)) { console.error('缺清单文件:', FILE); process.exit(1); }
  const text = fs.readFileSync(FILE, 'utf8');
  const b = await chromium.launch({ headless: true, executablePath: CHROME, args: ['--no-sandbox'] });
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 160)); });
  await p.addInitScript(() => {
    try {
      localStorage.setItem('radioAudibleOnboarded', 'skip');
      localStorage.setItem('radioAudibleLangs', '[]');
      localStorage.setItem('brLoginSkipped', String(Date.now()));
    } catch (e) {}
  });

  console.log('=== 1) 全库导入（' + (text.length / 1048576).toFixed(1) + ' MB）===');
  await p.goto(APP, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(1200);
  await p.evaluate(() => window.LocalDB.clear());

  const seen = [];
  const poll = setInterval(async () => {
    try {
      seen.push(await p.evaluate(() => ({
        visible: !document.getElementById('rwImportProgress').hidden,
        phase: (document.getElementById('rwProgPhase') || {}).textContent || '',
        stats: (document.getElementById('rwProgStats') || {}).textContent || '',
      })));
    } catch (e) {}
  }, 300);
  const t0 = Date.now();
  const res = await p.evaluate(async t => await window.rwHandleImportText(t, 'full-library.m3u8'), text);
  const dt = Date.now() - t0;
  clearInterval(poll);

  ok('导入完成', res.added > 40000, JSON.stringify(res));
  ok('导入耗时 < 8s', dt < 8000, dt + 'ms');
  ok('进度浮层出现过', seen.some(s => s.visible), '采样 ' + seen.length + ' 次');
  ok('进度含百分比与速率', seen.some(s => /%/.test(s.stats) && /台\/秒|stations\/s/.test(s.stats)),
     (seen.find(s => /%/.test(s.stats)) || {}).stats);
  const doneState = await p.evaluate(() => ({
    title: document.getElementById('rwProgTitle').textContent,
    phase: document.getElementById('rwProgPhase').textContent,
    closeVisible: !document.getElementById('rwProgClose').hidden,
  }));
  ok('完成态可关闭', doneState.closeVisible, doneState.title + ' / ' + doneState.phase);

  console.log('=== 2) count() 走 COUNT 查询 ===');
  const tCount = await p.evaluate(async () => {
    const t = performance.now();
    const n = await window.LocalDB.count();
    return { ms: Math.round(performance.now() - t), n };
  });
  ok('count 与库内一致', tCount.n === res.added, JSON.stringify(tCount));
  ok('count 耗时 < 50ms', tCount.ms < 50, tCount.ms + 'ms');

  console.log('=== 3) 主列表分块渲染 ===');
  // 导入后主列表刷新是异步的，等 window.stations 就绪再测渲染
  await p.waitForFunction(() => (window.stations || []).length > 40000, { timeout: 20000 }).catch(() => {});
  const chunk = await p.evaluate(() => {
    eval('_currentPage = "all"'); // 让 displayStations 不因推荐页早返回
    const t = performance.now();
    window.displayStations(window.stations, true);
    const items = document.querySelectorAll('#stationList .station-item');
    return {
      ms: Math.round(performance.now() - t),
      first: items.length,
      sentinel: (document.querySelector('#stationList .rw-more') || {}).textContent || '',
      firstId: items[0] ? items[0].id : '',
    };
  });
  ok('首屏只渲染 60 条', chunk.first === 60, JSON.stringify(chunk));
  ok('首屏耗时 < 300ms', chunk.ms < 300, chunk.ms + 'ms');
  ok('有「继续加载」哨兵', /46,?\d{3}|[\d,]+/.test(chunk.sentinel), chunk.sentinel);
  const more = await p.evaluate(() => {
    document.querySelector('#stationList .rw-more button').click();
    return document.querySelectorAll('#stationList .station-item').length;
  });
  ok('点继续加载后追加', more === 360, more + ' 条');

  console.log('=== 4) 取消导入 ===');
  await p.evaluate(() => window.LocalDB.clear());
  const pr = p.evaluate(async t => await window.rwHandleImportText(t, 'cancel.m3u8'), text);
  await p.waitForTimeout(300);
  const clicked = await p.evaluate(() => {
    const btn = document.getElementById('rwProgCancel');
    if (btn && !btn.hidden) { btn.click(); return true; }
    return false;
  });
  const cres = await pr.catch(e => ({ error: e.message }));
  const cstate = await p.evaluate(() => ({
    title: document.getElementById('rwProgTitle').textContent,
    cancelHidden: document.getElementById('rwProgCancel').hidden,
    n: null,
  }));
  const ccount = await p.evaluate(() => window.LocalDB.count());
  ok('取消被响应', cres.cancelled === true, JSON.stringify(cres));
  ok('只写入部分数据', ccount > 0 && ccount < res.added, '库内 ' + ccount);
  ok('浮层显示已取消', /取消/.test(cstate.title) || /cancel/i.test(cstate.title), cstate.title);

  console.log('=== 5) 小清单不闪浮层 ===');
  await p.evaluate(() => window.LocalDB.clear());
  await p.evaluate(() => document.getElementById('rwProgClose').click());
  const small = '#EXTM3U\n#EXTINF:0,A\nhttp://a.example/1\n#EXTINF:0,B\nhttp://b.example/2\n#EXTINF:0,C\nhttp://c.example/3\n';
  const sres = await p.evaluate(async t => await window.rwHandleImportText(t, 'small.m3u8'), small);
  const shidden = await p.evaluate(() => document.getElementById('rwImportProgress').hidden);
  ok('3 台全部入库', sres.added === 3, JSON.stringify(sres));
  ok('小清单不弹浮层', shidden === true);

  console.log('=== 6) JS 错误 ===');
  ok('无 JS 错误', errs.length === 0, errs.slice(0, 3).join(' | '));

  console.log('\n=== 结论: ' + (fail === 0 ? 'PASS ✅' : 'FAIL ❌') + ' （' + pass + ' passed, ' + fail + ' failed）===');
  await b.close();
  process.exit(fail === 0 ? 0 : 1);
})();
