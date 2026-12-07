// 用 node:sqlite 模拟 capacitor-sqlite 插件，真跑 StationStore 的 page / all(lite) / get
//
// 跑法：node --experimental-sqlite scripts/verify-sqlite-page.cjs
// 依赖：exports/radioworkshop-full-library.json（scripts/export-full-list.py 生成）
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const db = new DatabaseSync(':memory:');
let queryCount = 0, bytesOut = 0;

const proxy = {
  async createConnection() { return { result: true }; },
  async open() { return { result: true }; },
  async execute({ statements }) { db.exec(statements); return { changes: { changes: 0 } }; },
  async query({ statement, values }) {
    queryCount++;
    const st = db.prepare(statement);
    const rows = values ? st.all(...values) : st.all();
    bytesOut += JSON.stringify(rows).length;
    return { values: rows };
  },
  async run({ statement, values }) {
    const st = db.prepare(statement);
    const info = values ? st.run(...values) : st.run();
    return { changes: { changes: info.changes } };
  },
  async executeSet({ set }) {
    db.exec('BEGIN');
    let changes = 0;
    try {
      // 真实 CapacitorSQLite 会回传插入行数；addMany 依赖它统计 added
      for (const s of set) {
        const info = db.prepare(s.statement).run(...(s.values || []));
        changes += Number(info.changes) || 0;
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return { changes: { changes } };
  },
  async closeConnection() { return { result: true }; },
};

global.window = global;
global.Capacitor = { isNativePlatform: () => true, Plugins: { CapacitorSQLite: proxy } };

require(require('path').join(__dirname, '..', 'www/engine/sqlite-schema.js'));
require(require('path').join(__dirname, '..', 'www/engine/station-store.js'));
const S = global.StationStore;

const pass = [], fail = [];
function ok(name, cond, extra) { (cond ? pass : fail).push(name + (extra ? ' → ' + extra : '')); }

(async () => {
  console.log('驱动:', S.driver, '| 投影列数:', S.LIST_COLS.length);

  const src = JSON.parse(fs.readFileSync(require('path').join(__dirname, '..', 'exports/radioworkshop-full-library.json'), 'utf8')).stations;
  const rows = src.map((s, i) => Object.assign({}, s, { station_uuid: 'rw-' + i, uuid: 'rw-' + i }));

  let t = Date.now();
  const ins = await S.addMany(rows);
  const tIns = Date.now() - t;
  console.log(`导入 ${rows.length} 条 → added=${ins.added} skipped=${ins.skipped} 用时 ${tIns}ms`);

  const total = await S.count();
  // 源里有 17 条同流地址重复，addMany 按 url 去重跳过 → 以实际写入数为准
  ok('count 与实际写入一致', total === ins.added, total + ' / ' + ins.added);

  // 1) page 语义
  t = Date.now(); bytesOut = 0;
  const p1 = await S.page({ offset: 0, limit: 150 });
  const tPage = Date.now() - t;
  ok('page 返回 150 条', p1.length === 150, p1.length);
  ok('page 只带投影列', Object.keys(p1[0]).length <= S.LIST_COLS.length + 1,
    Object.keys(p1[0]).length + ' 键（含 uuid）');
  ok('page 无重列（uuid 映射）', p1[0].uuid === p1[0].station_uuid);
  ok('page 核心字段有值', !!(p1[0].name && p1[0].url && p1[0].country), p1[0].name + ' / ' + p1[0].country);

  const p2 = await S.page({ offset: 100, limit: 50 });
  ok('page offset 正确', p2[0].station_uuid === p1[100].station_uuid,
    p2[0].station_uuid + ' vs ' + p1[100].station_uuid);

  const pEnd = await S.page({ offset: total - 10, limit: 100 });
  ok('page 越界尾部只返回剩余', pEnd.length === 10, pEnd.length);

  // 2) all lite vs 全字段
  bytesOut = 0;
  t = Date.now();
  const lite = await S.all({ lite: true });
  const tLite = Date.now() - t, bytesLite = bytesOut;

  bytesOut = 0;
  t = Date.now();
  const full = await S.all();
  const tFull = Date.now() - t, bytesFull = bytesOut;

  ok('all(lite) 条数正确', lite.length === total, lite.length + ' / ' + total);
  ok('all() 全字段条数正确', full.length === total, full.length + ' / ' + total);
  ok('all(lite) 字段少于全字段', Object.keys(lite[0]).length < Object.keys(full[0]).length,
    Object.keys(lite[0]).length + ' vs ' + Object.keys(full[0]).length);
  console.log(`all(lite) ${tLite}ms / ${(bytesLite / 1024 / 1024).toFixed(1)}MB  ·  all(full) ${tFull}ms / ${(bytesFull / 1024 / 1024).toFixed(1)}MB`);
  console.log(`投影后数据量降到 ${(bytesLite / bytesFull * 100).toFixed(0)}%，读取快 ${(tFull / tLite).toFixed(1)}×`);

  // 3) 首屏一页即全量前缀（原地扩充的前提）
  let prefixOk = true;
  for (let i = 0; i < 150; i++) {
    if (p1[i].url !== lite[i].url) { prefixOk = false; break; }
  }
  ok('首屏一页是全量数组的前缀（同序）', prefixOk);

  // 4) get 仍是全字段
  const one = await S.get(p1[0].station_uuid);
  ok('get 返回全字段', Object.keys(one).length === Object.keys(full[0]).length,
    Object.keys(one).length + ' vs ' + Object.keys(full[0]).length);

  console.log('\npage(0,150) 首屏读取: ' + tPage + 'ms');
  console.log('\n通过 ' + pass.length + ' / ' + (pass.length + fail.length));
  pass.forEach(n => console.log('  ✓ ' + n));
  fail.forEach(n => console.log('  ✗ ' + n));
  process.exit(fail.length ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
