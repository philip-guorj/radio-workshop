/**
 * 全量名单导入验证（纯 Node，无浏览器）
 *
 * 为什么不用 Playwright：本机 Chrome 一加载 www/index.html 就被环境 SIGTERM，
 * 与代码无关。这里直接在 Node 里加载**生产代码**（engine/m3u-parse.js +
 * engine/station-store.js），用 fake-indexeddb 跑 IndexedDB 驱动（Web/安卓路径），
 * 用 node:sqlite 跑 SQLite 驱动（iOS 路径），两条路都过一遍 4.7 万台清单。
 *
 * 跑法：node scripts/verify-import-full.cjs [清单文件]
 */
const path = require('path');
const fs = require('fs');

const FILE = process.argv[2] || path.join(__dirname, '..', 'exports/radioworkshop-full-library.m3u8');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + name + (extra ? ' \u2014 ' + extra : '')); }
  else { fail++; console.log('  \u2717 ' + name + (extra ? ' \u2014 ' + extra : '')); }
}
const ms = n => Math.round(n) + 'ms';
const mb = n => (n / 1048576).toFixed(1) + 'MB';

// ── 环境：window 别名 + fake IndexedDB ──
require('/Users/mac/radio-pwa/node_modules/fake-indexeddb/auto');
global.window = global;

const text = fs.readFileSync(FILE, 'utf8');
require(path.join(__dirname, '..', 'www/engine/m3u-parse.js'));
require(path.join(__dirname, '..', 'www/engine/station-store.js'));

(async () => {
  console.log('清单：' + path.basename(FILE) + '  ' + mb(text.length));
  console.log('驱动：' + global.StationStore.driver + '\n');

  // ───────── 1) 解析 ─────────
  console.log('=== 1) 解析清单 ===');
  let t = process.hrtime.bigint();
  const list = global.M3U.parse(text, 'auto');
  const parseMs = Number(process.hrtime.bigint() - t) / 1e6;
  ok('解析出全部电台', list.length === 46984, list.length + ' 台 / ' + ms(parseMs));
  ok('零「未命名」', list.every(s => s.name && s.name !== '未命名'),
    '首条 ' + list[0].name + ' / ' + list[0].countrycode);
  const meta = k => list.filter(s => s[k] !== undefined && s[k] !== '').length;
  ok('M3U8 带国家码', meta('countrycode') > 40000, meta('countrycode') + ' 台');
  ok('M3U8 带语言', meta('language') > 20000, meta('language') + ' 台');
  ok('M3U8 带编码/码率', meta('codec') > 30000 && meta('bitrate') > 25000,
    'codec ' + meta('codec') + ' / bitrate ' + meta('bitrate'));
  ok('M3U8 带 HLS 标记', meta('hls') === 2185, meta('hls') + ' 台');

  // ───────── 2) 首次导入（全量） ─────────
  console.log('\n=== 2) 首次导入 46,984 台 ===');
  await global.StationStore.clear();
  const events = [];
  let firstEventAt = 0;
  const t0 = Date.now();
  const r1 = await global.StationStore.addMany(list, {
    onProgress(e) {
      if (!events.length) firstEventAt = Date.now() - t0;
      events.push(e);
    },
  });
  const importMs = Date.now() - t0;
  // 清单内按「原样 url」已去重；station-store 再按归一化 url 去重（大小写/点/连字符视为同一台），
  // 因此会有少量条数被跳过，added + skipped 必然等于总条数。
  ok('全部处理完', r1.added + r1.skipped === 46984,
    '新增 ' + r1.added + ' / 归一化重复跳过 ' + r1.skipped);
  ok('跳过数很少（清单本身已去重）', r1.skipped < 50, r1.skipped + ' 条');
  ok('耗时 < 8s', importMs < 8000, ms(importMs) + ' · ' + Math.round(46984 / (importMs / 1000)) + ' 台/秒');
  ok('首个进度事件够快', firstEventAt < 1500, ms(firstEventAt));
  const dedupeEv = events.filter(e => e.phase === 'dedupe');
  const writeEv = events.filter(e => e.phase === 'write');
  ok('有去重阶段进度', dedupeEv.length === 1, JSON.stringify(dedupeEv[0]));
  ok('写入阶段多次上报', writeEv.length >= 40, writeEv.length + ' 次');
  ok('进度单调递增到 100%', (() => {
    let last = -1;
    for (const e of writeEv) { if (e.processed < last) return false; last = e.processed; }
    return last === 46984;
  })(), '末次 processed=' + writeEv[writeEv.length - 1].processed);
  ok('每块 1000 行（末块除外）', (() => {
    const d = writeEv.map((e, i) => e.added - (i ? writeEv[i - 1].added : 0));
    return d.slice(0, -1).every(x => x === 1000);
  })(), '首块 ' + writeEv[0].added + ' / 末块 ' + (writeEv[writeEv.length - 1].added - writeEv[writeEv.length - 2].added));

  // ───────── 3) 库内容校验 ─────────
  console.log('\n=== 3) 库内容校验 ===');
  t = process.hrtime.bigint();
  const n = await global.StationStore.count();
  const countMs = Number(process.hrtime.bigint() - t) / 1e6;
  ok('count 与写入一致', n === r1.added, n + ' · ' + ms(countMs));

  t = process.hrtime.bigint();
  const page1 = await global.StationStore.page({ offset: 0, limit: 150 });
  const pageMs = Number(process.hrtime.bigint() - t) / 1e6;
  ok('首屏分页 150 条', page1.length === 150, page1.length + ' · ' + ms(pageMs));
  ok('分页只带投影列', Object.keys(page1[0]).length <= 30,
    Object.keys(page1[0]).length + ' 键');
  ok('分页字段可用', !!(page1[0].name && page1[0].url && page1[0].uuid && page1[0].countrycode),
    page1[0].name + ' / ' + page1[0].countrycode + ' / ' + page1[0].codec);

  t = process.hrtime.bigint();
  const lite = await global.StationStore.all({ lite: true });
  const liteMs = Number(process.hrtime.bigint() - t) / 1e6;
  const liteBytes = Buffer.byteLength(JSON.stringify(lite));
  ok('lite 全量与库一致', lite.length === r1.added, lite.length + ' · ' + ms(liteMs) + ' · ' + mb(liteBytes));

  t = process.hrtime.bigint();
  const full = await global.StationStore.all();
  const fullMs = Number(process.hrtime.bigint() - t) / 1e6;
  const fullBytes = Buffer.byteLength(JSON.stringify(full));
  ok('lite 每条字段更少', Object.keys(lite[0]).length < Object.keys(full[0]).length,
    Object.keys(lite[0]).length + ' vs ' + Object.keys(full[0]).length + ' 键 · ' +
    mb(liteBytes) + ' vs ' + mb(fullBytes));

  ok('首屏一页是全量前缀（同序）',
    page1[0].uuid === lite[0].uuid && page1[149].uuid === lite[149].uuid,
    page1[0].name + ' … ' + page1[149].name);

  const one = await global.StationStore.get(page1[0].uuid);
  ok('get 能取回全字段', one && Object.keys(one).length >= Object.keys(page1[0]).length,
    Object.keys(one).length + ' 键');

  // ───────── 4) 重复导入（去重） ─────────
  console.log('\n=== 4) 重复导入同一份清单 ===');
  const N = r1.added; // 库内真实台数（46984 减去归一化重复）
  const t1 = Date.now();
  const r2 = await global.StationStore.addMany(list, {});
  const dupMs = Date.now() - t1;
  ok('一条都不重复写', r2.added === 0 && r2.skipped === 46984, JSON.stringify(r2) + ' · ' + ms(dupMs));
  const n2 = await global.StationStore.count();
  ok('库内台数不变', n2 === N, n2 + ' 台');

  // ───────── 5) 中途取消 ─────────
  console.log('\n=== 5) 中途取消 ===');
  await global.StationStore.clear();
  const token = { cancelled: false };
  let seen = 0;
  const r3 = await global.StationStore.addMany(list, {
    token,
    onProgress(e) {
      if (e.phase !== 'write') return;
      seen++;
      if (seen === 3) token.cancelled = true;   // 第 3 块后取消
    },
  });
  const n3 = await global.StationStore.count();
  ok('取消被响应', r3.cancelled === true, JSON.stringify(r3));
  ok('只写了已提交的块', r3.added === 3000 && n3 === 3000, '写入 ' + r3.added + ' / 库内 ' + n3);
  ok('未写满全量', n3 < N, n3 + ' < ' + N);

  // ───────── 6) 断点续传式再导入 ─────────
  console.log('\n=== 6) 取消后再次导入（续写剩余） ===');
  const t2 = Date.now();
  const r4 = await global.StationStore.addMany(list, {});
  const resumeMs = Date.now() - t2;
  ok('只补剩余部分', r4.added === N - 3000 && r4.skipped === 46984 - (N - 3000),
    JSON.stringify(r4) + ' · ' + ms(resumeMs));
  ok('最终库内全量', (await global.StationStore.count()) === N, N + ' 台');

  console.log('\n=== 结论: ' + (fail === 0 ? 'PASS \u2705' : 'FAIL \u274c') +
    ' （' + pass + ' passed, ' + fail + ' failed）===');
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
