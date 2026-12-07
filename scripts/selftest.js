#!/usr/bin/env node
/**
 * RadioWorkshop · 引擎自测（纯函数部分）
 * 验证 M3U 解析 / 流路由 / 本地库去重哈希。IndexedDB 部分需浏览器，不在此测。
 * 用法：node scripts/selftest.js
 */
// ── 提供最小 window / location / indexedDB 桩，使 engine IIFE 可执行 ──
global.window = global;
global.location = { href: 'https://radioworkshop.local/', origin: 'https://radioworkshop.local' };

// 顺序加载（与 index.html 一致）
// 注入代理引擎 base（技术转发用），使路由的 fallbackProxy 生效
global.RW_PROXY_BASE = 'https://breezeradio.com.cn/proxy/audio?url=';
require('../www/engine/stream-router.js');
require('../www/engine/m3u-parse.js');
require('../www/engine/batch-parse.js');
require('../www/engine/station-store.js');
require('../www/engine/stream-diagnose.js');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  [' + extra + ']' : '')); }
}

console.log('\n[1] M3U 解析');
const m3uText = [
  '#EXTM3U',
  '#EXTINF:-1,BBC World Service',
  'http://stream.live.vc.bbcmedia.co.uk/bbc_world_service',
  '#EXTINF:-1,Radio France',
  'https://r5.radiofrance.fr/r5-midfi.mp3',
].join('\n');
let parsed = M3U.parse(m3uText, 'auto');
ok('解析出 2 台', parsed.length === 2, 'got ' + parsed.length);
ok('名称正确', parsed[0].name === 'BBC World Service' && parsed[1].name === 'Radio France');
ok('URL 正确', parsed[0].url.indexOf('bbc') > 0 && parsed[1].url.indexOf('r5.radiofrance') > 0);

// 标准 IPTV 写法：扩展属性在逗号前（第三方 m3u 绝大多数如此）
const iptvText = [
  '#EXTM3U',
  '#EXTINF:-1 tvg-id="one.fm" tvg-country="CH" tvg-language="German" tvg-logo="http://x/l.png" group-title="Pop",One FM',
  'http://stream.onefm.ch/live',
  '#EXTINF:-1 tvg-country="US",Radio, The Best',
  'http://stream.example.com/best',
].join('\n');
const iptv = M3U.parse(iptvText, 'auto');
ok('IPTV 属性在逗号前：解析 2 台', iptv.length === 2, 'got ' + iptv.length);
ok('IPTV 台名不被属性污染', iptv[0].name === 'One FM', 'got "' + iptv[0].name + '"');
ok('IPTV tvg-country → countrycode', iptv[0].countrycode === 'CH', 'got ' + iptv[0].countrycode);
ok('IPTV tvg-language → language', iptv[0].language === 'German');
ok('IPTV tvg-logo → favicon', iptv[0].favicon === 'http://x/l.png');
ok('IPTV 台名自带逗号完整保留', iptv[1].name === 'Radio, The Best', 'got "' + iptv[1].name + '"');

// 属性写在逗号后（部分工具）也不能把逗号带进台名
const attrAfter = M3U.parse('#EXTM3U\n#EXTINF:0,countrycode="CH" codec="MP3",One FM\nhttp://a.example/1', 'auto');
ok('属性在逗号后：台名干净', attrAfter[0].name === 'One FM', 'got "' + attrAfter[0].name + '"');
ok('属性在逗号后：属性保留', attrAfter[0].countrycode === 'CH' && attrAfter[0].codec === 'MP3');

// 无台名 → 退回 URL 尾段，不留空
const noName = M3U.parse('#EXTM3U\n#EXTINF:-1 tvg-country="US",\nhttp://a.example/3', 'auto');
ok('无台名回退 URL 尾段', noName[0].name === '3', 'got "' + noName[0].name + '"');

// URL 缺斜杠的上游笔误要能纠正（http:host → http://host）
const badUrl = M3U.parse('#EXTM3U\n#EXTINF:-1 tvg-country="CA",Eurodance\nhttp:quincy.example.com:2380/stream', 'auto');
ok('url 少两个斜杠被纠正', badUrl.length === 1 && badUrl[0].url === 'http://quincy.example.com:2380/stream', JSON.stringify(badUrl[0] || null));
const badUrl2 = M3U.parse('#EXTM3U\n#EXTINF:-1,Test\nhttp:/host.example/x', 'auto');
ok('url 少一个斜杠被纠正', badUrl2[0] && badUrl2[0].url === 'http://host.example/x', JSON.stringify(badUrl2[0] || null));
ok('非 http 协议仍丢弃', M3U.parse('#EXTM3U\n#EXTINF:-1,X\nftp://a/b', 'auto').length === 0);

// .pls
const plsText = 'playlist\nFileNumber1\nTitle1=My Music\nFileURL1=http://live.kexp.org/kexp128.mp3;\nFileNumber2\n';
let p2 = M3U.parse(plsText, 'pls');
ok('.pls 解析 1 台', p2.length === 1, 'got ' + p2.length);
ok('.pls 名称', p2[0] && p2[0].name === 'My Music');

// auto 判别
ok('auto 识别 pls', M3U.parse(plsText, 'auto').length === 1);

console.log('\n[2] 流类型探测');
ok('hls', StreamRouter.detectType('https://x.live.m3u8') === 'hls');
ok('mp3', StreamRouter.detectType('http://x/128.mp3') === 'mp3_direct');
ok('icecast', StreamRouter.detectType('http://x:8000/live') === 'icecast');
ok('aac', StreamRouter.detectType('https://x/out.aac') === 'aac_direct');

console.log('\n[3] 路由（http→https 升级 + 代理兜底）');
let r = StreamRouter.resolve({ url: 'http://live.kexp.org/kexp128.mp3', stream_type: 'mp3_direct' });
ok('http 升级为 https', r.url.indexOf('https://live.kexp.org') === 0, r.url);
ok('标记 upgradedFromHttp', r.upgradedFromHttp === true);
ok('有代理兜底', typeof r.fallbackProxy === 'string');

console.log('\n[4] 本地库去重哈希（uuidOf / normUrl）');
ok('同源同哈希', StationStore.uuidOf('http://A.com/live', 'X') === StationStore.uuidOf('https://a.com/live', 'X'));
ok('normUrl 归一化', StationStore.normUrl('  HTTP://X.COM/live ') === StationStore.normUrl('https://x.com/live'));
ok('不同台不同哈希', StationStore.uuidOf('http://a.com', 'a') !== StationStore.uuidOf('http://b.com', 'b'));

console.log('\n[5] 手填批量解析（batch-parse）');
const batchText = [
  'My News,https://news.example.com/live',
  'https://music.example.com/stream.m3u8',
  '',
  '# comment line',
  'Bad Line Not A URL',
  'Radio,https://radio.example.com:8000/live',
].join('\n');
let b = BatchParse.parseLines(batchText, 'Default');
ok('解析出 3 台（跳过空/注释/非URL）', b.length === 3, 'got ' + b.length);
ok('名称,URL 取逗号前名', b[0] && b[0].name === 'My News' && b[0].url === 'https://news.example.com/live');
ok('仅URL 行用默认名', b[1] && b[1].url === 'https://music.example.com/stream.m3u8' && b[1].name === 'Default');
ok('带端口 ICEcast 行', b[2] && b[2].name === 'Radio' && b[2].url === 'https://radio.example.com:8000/live');

console.log('\n[6] 体检 API 存在');
ok('diagnose 可调用', typeof StreamDiagnose.diagnose === 'function');

console.log('\n[7] 多格式清单解析（JSON / CSV）');
// JSON 数组（对齐寰宇听风 stations 导出字段）
const rwJson = JSON.stringify([
  { name: 'BBC World Service', url: 'http://stream.live.vc.bbcmedia.co.uk/bbc_world_service', country: 'United Kingdom', countrycode: 'GB', language: 'English', tags: 'news,talk', stream_type: 'generic', favoritecode: 'bbcws' },
  { title: 'Radio France', stream: 'https://r5.radiofrance.fr/r5-midfi.mp3', codec: 'MP3' },
]);
let j = M3U.parseJSON(rwJson);
ok('JSON 解析 2 台', j.length === 2, 'got ' + j.length);
ok('JSON 保留 country/language/tags', j[0] && j[0].country === 'United Kingdom' && j[0].language === 'English' && j[0].tags === 'news,talk');
ok('JSON 保留 favoritecode/stream_type', j[0] && j[0].favoritecode === 'bbcws' && j[0].stream_type === 'generic');
ok('JSON 字段名容错(title/stream)', j[1] && j[1].name === 'Radio France' && j[1].url === 'https://r5.radiofrance.fr/r5-midfi.mp3');

// auto 识别 JSON
ok('auto 识别 JSON', M3U.parse(rwJson, 'auto').length === 2);

// CSV（表头含元数据列）
const rwCsv = 'name,url,country,language,tags,stream_type\n' +
  'My News,https://news.example.com/live,US,English,news,music\n' +
  '"Radio, Talk",https://talk.example.com/live,DE,German,talk,icecast';
let c = M3U.parseCSV(rwCsv);
ok('CSV 解析 2 台（含带逗号名称）', c.length === 2, 'got ' + c.length);
ok('CSV 名称含逗号正确', c[1] && c[1].name === 'Radio, Talk');
ok('CSV 保留元数据', c[0] && c[0].country === 'US' && c[0].language === 'English' && c[0].stream_type === 'music');
ok('CSV stream_type 映射正确(icecast)', c[1] && c[1].stream_type === 'icecast');

// auto 识别 CSV
ok('auto 识别 CSV', M3U.parse(rwCsv, 'auto').length === 2);

// 坏 JSON 返回 []
ok('坏 JSON 返回 []', M3U.parseJSON('{not json').length === 0);
// CSV 无 url 列返回 []
ok('CSV 无 url 列返回 []', M3U.parseCSV('a,b\n1,2').length === 0);

console.log('\n' + (fail === 0 ? '✅ 全部通过' : '❌ ' + fail + ' 项失败') + '  （' + pass + ' passed, ' + fail + ' failed）\n');
process.exit(fail === 0 ? 0 : 1);
