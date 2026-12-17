// latency-smoke.cjs — 延迟测量/着色/离线隐藏 端到端回归
//
// 前置（两个服务都要在跑）：
//   node scripts/dev-server.js 8124              # 提供 www/
//   node scripts/latency-test-streams.cjs 8125   # 提供 fast/slow/dead 三类测试端点
// 运行：
//   node scripts/latency-smoke.cjs
//
// 覆盖：单点探测准确性 → 全库扫描 → 回库字段 → 分位数重算 → 离线判定安全阀
//       → 探索页圆点着色 → 死链不出现在列表 → 未测台仍显示为灰
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');
const APP = 'http://127.0.0.1:8124/index.html?skipOnboarding=1&noLatencyAuto=1';
const S = 'http://127.0.0.1:8125';

function mkPack(kind) {
  const st = [];
  let i = 0;
  const mk = (name, url) => ({ name, url, country: 'United States', countrycode: 'US', language: 'english', tags: 'news', source: 'import' });
  if (kind === 'main') {
    // 12 快 + 6 慢 + 4 死链 = 22
    for (let k = 0; k < 12; k++) { i++; st.push(mk('Fast ' + i, S + '/fast' + i)); }
    for (let k = 0; k < 6; k++) { i++; st.push(mk('Slow ' + i, S + '/slow' + i)); }
    for (let k = 0; k < 4; k++) { i++; st.push(mk('Dead ' + i, S + '/dead' + i)); }
  } else {
    // 扫描结束后再导入：保持"未测"状态，用来验证灰点与"未测≠离线"
    for (let k = 0; k < 2; k++) { i++; st.push(mk('Late ' + i, S + '/fast-late' + i)); }
  }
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
  const page = await (await browser.newContext()).newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));

  await page.goto(APP, { waitUntil: 'commit', timeout: 20000 });
  await page.waitForFunction(() => {
    const m = document.querySelector('main');
    return m && m.innerHTML.length > 500;
  }, { timeout: 30000 });

  await page.evaluate(async (txt) => {
    try { await window.rwImportStations(txt, 'latency-pack.json'); } catch (e) {}
  }, mkPack('main'));
  await page.waitForTimeout(3000);

  check('① 测量模块已加载', await page.evaluate(() => !!(window.RWLatency && window.LocalDB)));

  // ② 单点探测准确性
  const probe = await page.evaluate(async (S) => ({
    fast: await window.RWLatency.probeOnce(S + '/fast-probe'),
    slow: await window.RWLatency.probeOnce(S + '/slow-probe'),
    dead: await window.RWLatency.probeOnce(S + '/dead-probe')
  }), S);
  console.log('   探测:', JSON.stringify(probe));
  check('② 快端点可达且 <200ms', probe.fast.ok && probe.fast.ms < 200, JSON.stringify(probe.fast));
  check('② 慢端点可达且 ≥400ms', probe.slow.ok && probe.slow.ms >= 400, JSON.stringify(probe.slow));
  check('② 死链判失败', probe.dead.ok === false, JSON.stringify(probe.dead));

  // ③ 全库扫描
  const scan = await page.evaluate(async () => (await window.RWLatency.start({ limit: 0 })) || window.RWLatency.stats());
  await page.waitForTimeout(1500);
  console.log('   扫描:', JSON.stringify(scan));
  check('③ 已扫 22 台', scan.scanned === 22, 'scanned=' + scan.scanned);
  check('③ 成功 18 台 / 失败 4 台', scan.ok === 18 && scan.fail === 4, `ok=${scan.ok} fail=${scan.fail}`);

  // ④ 回库校验
  const persisted = await page.evaluate(async () => {
    const rows = await window.LocalDB.getAll();
    const pick = re => rows.filter(r => re.test(r.url || ''));
    const avg = arr => arr.length ? Math.round(arr.reduce((a, b) => a + (b.delay_ms || 0), 0) / arr.length) : 0;
    const f = pick(/\/fast/), s = pick(/\/slow/), d = pick(/\/dead/);
    return {
      fast: { n: f.length, avg: avg(f), ok: f.filter(r => r.lastcheckok === 1).length, stamp: f.filter(r => !!r.lastchecktime).length },
      slow: { n: s.length, avg: avg(s), ok: s.filter(r => r.lastcheckok === 1).length },
      dead: { n: d.length, ok: d.filter(r => r.lastcheckok === 1).length, stamp: d.filter(r => !!r.lastchecktime).length }
    };
  });
  console.log('   回库:', JSON.stringify(persisted));
  check('④ 快台全部写入且 ok=1', persisted.fast.ok === persisted.fast.n && persisted.fast.stamp === persisted.fast.n && persisted.fast.avg > 0, JSON.stringify(persisted.fast));
  check('④ 慢台延迟显著高于快台', persisted.slow.avg > persisted.fast.avg * 3, `slow=${persisted.slow.avg} fast=${persisted.fast.avg}`);
  check('④ 死链 ok=0 且有时间戳', persisted.dead.ok === 0 && persisted.dead.stamp === persisted.dead.n, JSON.stringify(persisted.dead));

  // ⑤ 分位数
  const stats = await page.evaluate(() => window.delayStats);
  console.log('   delayStats:', JSON.stringify(stats));
  check('⑤ p33/p66 已重算', stats.p33 > 0 && stats.p66 >= stats.p33 && stats.count >= 10, JSON.stringify(stats));

  // ⑥ 离线判定
  const off = await page.evaluate(async () => {
    const rows = await window.LocalDB.getAll();
    const d = rows.filter(r => /\/dead/.test(r.url || ''));
    const f = rows.filter(r => /\/fast/.test(r.url || ''));
    return { deadOff: d.filter(r => window.RWLatency.isOffline(r)).length, deadN: d.length, fastOff: f.filter(r => window.RWLatency.isOffline(r)).length };
  });
  console.log('   离线:', JSON.stringify(off));
  check('⑥ 死链全判离线', off.deadOff === off.deadN && off.deadN > 0, JSON.stringify(off));
  check('⑥ 可达台不判离线', off.fastOff === 0);

  // ⑦ 扫描后再导入 2 台 → 保持未测，用于验证灰点与安全阀
  await page.evaluate(async (txt) => {
    try { await window.rwImportStations(txt, 'late-pack.json'); } catch (e) {}
  }, mkPack('late'));
  await page.waitForTimeout(2500);

  const lateOffline = await page.evaluate(async () => {
    const rows = await window.LocalDB.getAll();
    const l = rows.filter(r => /\/fast-late/.test(r.url || ''));
    return { n: l.length, offline: l.filter(r => window.RWLatency.isOffline(r)).length, stamp: l.filter(r => !!r.lastchecktime).length };
  });
  console.log('   未测台:', JSON.stringify(lateOffline));
  check('⑦ 未测台不被判离线（安全阀）', lateOffline.n > 0 && lateOffline.offline === 0 && lateOffline.stamp === 0, JSON.stringify(lateOffline));

  // ⑧ 渲染层：探索页列表（主列表在无头环境长期停在骨架屏，属既有行为，故用探索页验证）
  await page.evaluate(() => { if (window.switchPage) window.switchPage('explore'); });
  await page.waitForTimeout(1200);
  await page.evaluate(() => {
    if (window._rwApplyTileState) {
      window._RW_EXPLORE_TILE_STATE = {
        view: 'list', continent: '', country: null, countryName: null,
        state: '', type: 'news', language: ''
      };
      window._rwApplyTileState();
    }
    if (window._doExploreSearch) window._doExploreSearch();
  });
  await page.waitForTimeout(2500);

  const dots = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('.category-card'));
    const out = { total: cards.length, good: 0, warn: 0, bad: 0, unknown: 0, deadVisible: 0, lateVisible: 0 };
    cards.forEach(el => {
      const d = el.querySelector('.category-card-dot');
      const cls = d ? d.className : '';
      if (/delay-good/.test(cls)) out.good++;
      else if (/delay-warn/.test(cls)) out.warn++;
      else if (/delay-bad/.test(cls)) out.bad++;
      else out.unknown++;
      const nm = el.querySelector('.category-card-name');
      const txt = nm ? nm.textContent || '' : '';
      if (/Dead/.test(txt)) out.deadVisible++;
      if (/Late/.test(txt)) out.lateVisible++;
    });
    out.header = ((document.getElementById('exploreResults') || {}).innerText || '').split('\n')[0];
    return out;
  });
  console.log('   列表卡片:', JSON.stringify(dots));
  check('⑧ 存在绿点（低延迟）', dots.good > 0, 'good=' + dots.good);
  check('⑧ 存在橙/红点（高延迟）', dots.warn + dots.bad > 0, `warn=${dots.warn} bad=${dots.bad}`);
  check('⑧ 死链不出现在列表', dots.deadVisible === 0, 'deadVisible=' + dots.deadVisible);
  check('⑧ 未测台仍显示且为灰点', dots.lateVisible > 0 && dots.unknown > 0, `late=${dots.lateVisible} unknown=${dots.unknown}`);
  // 总数 24（12快+6慢+4死+2未测），隐藏 4 台死链 → 20
  check('⑧ 结果计数已排除离线台（24-4=20）', /共\s*20\s*台/.test(dots.header || ''), 'header=' + dots.header);

  check('⑨ 零 pageerror', errors.length === 0, errors.join(' | ').slice(0, 300));

  await browser.close();
  const pass = checks.filter(c => c.ok).length;
  console.log(`\n${pass}/${checks.length} checks PASS`);
  process.exit(pass === checks.length ? 0 : 1);
})().catch(e => {
  console.error('FATAL:', e);
  process.exit(1);
});
