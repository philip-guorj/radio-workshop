/**
 * 商店电台包格式校验（纯 Node，用 App 自己的解析器）
 *
 * 校验 build-all-packs.py 生成的 181 个包：
 *   1) 解析条数 = catalog 里登记的台数
 *   2) 台名不被扩展属性污染、无「未命名」
 *   3) 逗号前属性被正确还原成字段（tvg-country→countrycode 等）
 *   4) 台名自带逗号完整保留（旧写法会把逗号换成全角）
 *
 * 跑法：node scripts/verify-shop-packs.cjs
 */
const fs = require('fs');
const path = require('path');

global.window = global;
require(path.join(__dirname, '..', 'www/engine/m3u-parse.js'));

const ROOT = path.join(__dirname, '..', 'shop');
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'catalog.json'), 'utf8'));

let pass = 0, fail = 0;
const problems = [];
function ok(name, cond, extra) {
  if (cond) pass++;
  else { fail++; problems.push(name + (extra ? ' — ' + extra : '')); }
}

// 第一个不在引号内的逗号（属性值里可能自带逗号：tvg-language="english,spanish"）
function bareComma(s) {
  let inQ = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') inQ = !inQ;
    else if (c === ',' && !inQ) return i;
  }
  return -1;
}

const packs = catalog.packs.filter(p => (p.kind || 'stations') === 'stations');
console.log('待校验电台包：' + packs.length + ' 个\n');

let totalStations = 0, totalAttrCountry = 0, totalAttrLang = 0, commaNames = 0;
const sampleNames = [];

for (const p of packs) {
  const file = path.join(ROOT, 'packages', p.id + '.m3u8');
  if (!fs.existsSync(file)) { fail++; problems.push('缺文件 ' + p.id + '.m3u8'); continue; }
  const text = fs.readFileSync(file, 'utf8');
  const rows = global.M3U.parse(text, 'auto');
  totalStations += rows.length;

  // 格式必须是标准 IPTV 写法：属性在逗号前，逗号后是纯台名。
  // 老写法 `#EXTINF:0,台名 countrycode="US"` 我们自己能解析，但 VLC/Kodi 会把属性当台名。
  const extinfLines = text.split(/\r?\n/).filter(l => /^#EXTINF:/i.test(l));
  const legacy = extinfLines.filter(l => {
    const i = bareComma(l);                        // 注意：属性值里可能含逗号
    return i >= 0 && /=\s*"/.test(l.slice(i + 1));  // 逗号后还有 k="v" → 老写法
  });
  ok(p.id + ' 无老式「属性在逗号后」写法', legacy.length === 0,
    legacy.length + ' 行，例：' + (legacy[0] || '').slice(0, 80));

  ok(p.id + ' 条数 = catalog', rows.length === p.count, rows.length + ' vs ' + p.count);
  ok(p.id + ' 无未命名', rows.every(r => r.name && r.name !== '未命名'));
  // 台名不能被属性片段污染
  ok(p.id + ' 台名干净', rows.every(r => !/="|[a-z_]+\s*=\s*"/.test(r.name)),
    (rows.find(r => /="/.test(r.name)) || {}).name);
  ok(p.id + ' url 合法', rows.every(r => /^https?:\/\//i.test(r.url)));

  const withCc = rows.filter(r => r.countrycode).length;
  const withLang = rows.filter(r => r.language).length;
  totalAttrCountry += withCc;
  totalAttrLang += withLang;
  for (const r of rows) {
    if (r.name.includes(',')) {
      commaNames++;
      if (sampleNames.length < 3) sampleNames.push(r.name);
    }
  }
}

// 汇总指标（全库包单独看，最能说明属性覆盖率）
const allPack = packs.find(p => p.id === 'all-stations');
if (allPack) {
  const rows = global.M3U.parse(
    fs.readFileSync(path.join(ROOT, 'packages/all-stations.m3u8'), 'utf8'), 'auto');
  const pct = k => Math.round(rows.filter(r => r[k]).length / rows.length * 100) + '%';
  console.log('全库包 ' + rows.length + ' 台属性覆盖：');
  console.log('  countrycode ' + pct('countrycode') + ' · language ' + pct('language') +
    ' · codec ' + pct('codec') + ' · bitrate ' + pct('bitrate') +
    ' · tags ' + pct('tags') + ' · favicon ' + pct('favicon'));
  ok('全库包台数 = 46,992', rows.length === 46992, String(rows.length));
  ok('全库包国家码覆盖率 > 85%', rows.filter(r => r.countrycode).length / rows.length > 0.85, pct('countrycode'));
  ok('全库包无一属性值残留 null', !rows.some(r => Object.values(r).some(v => String(v).toLowerCase() === 'null')));
}

console.log('\n合计 ' + totalStations + ' 台 · 带国家码 ' + totalAttrCountry +
  ' · 带语言 ' + totalAttrLang + ' · 台名含逗号 ' + commaNames);
if (sampleNames.length) console.log('逗号台名样例：' + sampleNames.join(' | '));
ok('台名含逗号的台能完整保留', commaNames > 0, commaNames + ' 台');

console.log('\n=== ' + (fail === 0 ? 'PASS \u2705' : 'FAIL \u274c') +
  ' （' + pass + ' passed, ' + fail + ' failed）===');
if (problems.length) {
  console.log('\n问题：');
  problems.slice(0, 15).forEach(x => console.log('  - ' + x));
}
process.exit(fail === 0 ? 0 : 1);
