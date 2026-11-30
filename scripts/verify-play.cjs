/**
 * M1 试听验证（Playwright, CJS）
 * 1) 驱动 App 真实界面：「批量导入」文件选择器喂入 exports/rw-200.json → 真实 M3U.parse + IndexedDB
 * 2) 全量 200 台可达性扫描（StreamRouter.resolve：直连失败自动切 breezeradio 代理；并发池提速）
 * 3) 抽 3 台真实出声（HLS/MP3/ICEcast 各一）：hls.js / <audio> readyState+currentTime
 */
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');

const FILE = '/Users/mac/radio-pwa/exports/rw-200.json';
const APP = 'http://localhost:8123/index.html';
const CONC = 10;

// 并发池
async function pool(items, worker, n) {
  let i = 0;
  const runners = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const j = i++; await worker(items[j], j); }
  });
  await Promise.all(runners);
}

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('[PAGEERROR]', String(e).slice(0, 160)));
  page.on('dialog', (d) => d.dismiss().catch(() => {}));
  await page.addInitScript(`window.RW_PROXY_BASE = 'https://breezeradio.com.cn/proxy/audio?url=';`);
  await page.goto(APP, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!window.StationStore && !!window.M3U, null, { timeout: 10000 });

  // ── ① 导入（驱动 App 真实链路）──
  // 喂文件走真实 importFile（FileReader → M3U.parse → addMany → IndexedDB）。
  // 页内轮询等落库（IndexedDB 异步 + 导入耗时），返回纯数字；随后 reload 让 UI 从库重渲染。
  await page.setInputFiles('#file-import', FILE);
  const dbCount = await page.evaluate(async () => {
    for (let i = 0; i < 50; i++) {
      const n = await window.StationStore.all().then(a => a.length).catch(() => 0);
      if (n > 0) return n;
      await new Promise(r => setTimeout(r, 300));
    }
    return 0;
  });
  console.log('✅ 导入：IndexedDB 落库', dbCount, '台');
  if (dbCount === 0) { console.log('❌ 未落库，导入链路异常'); process.exit(1); }
  // reload → App 启动时 init() → renderLibrary() 从库渲染，确认 UI 出卡片
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!window.StationStore && !!window.M3U, null, { timeout: 10000 });
  const cards = await page.evaluate(async () => {
    for (let i = 0; i < 50; i++) {
      const n = document.querySelectorAll('#list .card').length;
      if (n > 0) return n;
      await new Promise(r => setTimeout(r, 300));
    }
    return 0;
  });
  console.log('✅ reload 后 UI 渲染卡片数:', cards);
  const inPage = dbCount;

  // ── ② 全量可达性扫描（并发池）──
  const res = await page.evaluate(async (CONC) => {
    const stations = await window.StationStore.all();
    const probe = async (url) => {
      try {
        const c = new AbortController();
        const timer = setTimeout(() => c.abort(), 8000);
        const r = await fetch(url, { method: 'GET', mode: 'cors', signal: c.signal, cache: 'no-store' });
        clearTimeout(timer);
        return { ok: r.ok, status: r.status };
      } catch (e) {
        return { ok: false, err: e.name === 'AbortError' ? 'timeout' : 'cors/net' };
      }
    };
    const out = [];
    let cursor = 0;
    async function worker(s) {
      const idx = cursor++;
      const r = window.StreamRouter.resolve(s);
      let rec;
      if (r.type === 'hls') {
        // HLS：试直连，CORS 失败则代理（代理必开 CORS）
        let d = await probe(r.url);
        if (d.ok) rec = { type: 'hls', ok: true, proxied: false };
        else if (r.fallbackProxy) { const f = await probe(r.fallbackProxy); rec = { type: 'hls', ok: !!f.ok, proxied: true }; }
        else rec = { type: 'hls', ok: false, proxied: false };
      } else {
        let d = await probe(r.url);
        if (d.ok) rec = { type: r.type, ok: true, proxied: false };
        else if (r.fallbackProxy) { const f = await probe(r.fallbackProxy); rec = { type: r.type, ok: !!f.ok, proxied: true }; }
        else rec = { type: r.type, ok: false, proxied: false };
      }
      out[idx] = { name: s.name, url: s.url, countrycode: s.countrycode, language: s.language, ...rec };
    }
    // 并发池
    const items = stations; let i = 0;
    const runners = Array.from({ length: Math.min(CONC, items.length) }, async () => {
      while (i < items.length) { const j = i++; await worker(items[j]); }
    });
    await Promise.all(runners);
    return out;
  }, CONC);

  const okDirect = res.filter(x => x.ok && !x.proxied).length;
  const okProxy = res.filter(x => x.ok && x.proxied).length;
  const fail = res.filter(x => !x.ok).length;
  console.log(`✅ 可达性扫描 ${res.length} 台：直连 ${okDirect} · 经代理 ${okProxy} · 不可达 ${fail}（可达率 ${((okDirect + okProxy) / res.length * 100).toFixed(1)}%）`);
  const deadType = {};
  res.forEach(x => { if (!x.ok) deadType[x.type] = (deadType[x.type] || 0) + 1; });
  console.log('  不可达按类型:', JSON.stringify(deadType), '| 示例:', res.filter(x => !x.ok).slice(0, 4).map(x => x.name).join(' / '));

  // ── ③ 抽 3 台出声（HLS / MP3 / ICEcast，从可达集合挑；用 App 同款 StreamRouter.resolve 算可播 URL，含代理兜底）──
  const pick = (t) => res.find(x => x.ok && x.type === t) || res.find(x => x.ok && (x.type === 'generic' || x.type === t));
  const picks = ['hls', 'mp3_direct', 'icecast'].map(pick).filter((v, i, a) => v && a.indexOf(v) === i).slice(0, 3);
  const playResults = [];
  for (const s of picks) {
    const rec = await page.evaluate(async ({ url, stream_type }) => {
      const audio = document.getElementById('audio');
      const st = { url, stream_type };
      const resv = window.StreamRouter.resolve(st);       // 与 app.js playStation 一致
      const type = resv.type || stream_type;
      const tryHls = (src, label) => new Promise((resolve) => {
        const hls = new window.Hls();
        let done = false;
        const fin = (o) => { if (done) return; done = true; try { hls.destroy(); } catch (e) {} resolve({ ...o, via: label }); };
        hls.loadSource(src); hls.attachMedia(audio);
        hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
          audio.play().catch(() => {});
          setTimeout(() => fin({ manifest: true, playing: !audio.paused && audio.readyState >= 2, currentTime: audio.currentTime.toFixed(2), readyState: audio.readyState }), 8000);
        });
        hls.on(window.Hls.Events.ERROR, (e, d) => { if (d.fatal) fin({ fatal: d.type }); });
        setTimeout(() => fin({ timeout: true, readyState: audio.readyState }), 18000);
      });
      const tryAudio = (src, label) => new Promise((resolve) => {
        audio.src = src;
        const t = setTimeout(() => resolve({ timeout: true, readyState: audio.readyState, via: label }), 18000);
        audio.play().then(() => setTimeout(() => { clearTimeout(t); resolve({ started: true, playing: !audio.paused, currentTime: audio.currentTime.toFixed(2), readyState: audio.readyState, via: label }); }, 8000))
          .catch((err) => { clearTimeout(t); resolve({ playError: String(err).slice(0, 50), readyState: audio.readyState, via: label }); });
      });
      if (type === 'hls' && window.Hls && Hls.isSupported()) {
        let r = await tryHls(resv.url, '直连');
        if ((r.fatal || r.timeout || r.playError) && resv.fallbackProxy) r = await tryHls(resv.fallbackProxy, '代理');
        return r;
      }
      let r = await tryAudio(resv.url, '直连');
      if (r.playError && resv.fallbackProxy) r = await tryAudio(resv.fallbackProxy, '代理');
      return r;
    }, { url: s.url, stream_type: s.type });
    let verdict;
    if (rec.manifest) verdict = rec.playing ? '🔊 出声播放中（' + rec.via + '）' : '📡 hls manifest 拉通（' + rec.via + '，headless 无声）';
    else if (rec.fatal) verdict = '❌ hls fatal:' + rec.fatal + '（' + (rec.via || '') + '）';
    else if (rec.playError) verdict = '⚠️ ' + (rec.via || '直连') + '被拒：' + rec.playError.slice(0, 40);
    else if (rec.started || (rec.readyState >= 3 && !rec.timeout)) verdict = '🔊 可播（' + rec.via + '，readyState=' + rec.readyState + (rec.currentTime ? '，currentTime=' + rec.currentTime + 's' : '') + '）';
    else if (rec.readyState >= 3) verdict = '📡 数据已缓冲可播（' + (rec.via || '') + '，readyState=' + rec.readyState + '，headless 无声）';
    else verdict = '⏱ 未出声（' + (rec.via || '') + '，readyState=' + rec.readyState + '）';
    playResults.push({ station: s.name, type: s.type, proxied: s.proxied, verdict });
  }
  console.log('✅ 出声验证（3 台抽样）:');
  playResults.forEach(r => console.log('  [' + r.type + (r.proxied ? '/代理' : '') + '] ' + r.station + ' → ' + r.verdict));

  await browser.close();
  console.log('\n=== M1 试听结论 ===');
  console.log(`导入 ${inPage} 台 · 可达率 ${((okDirect + okProxy) / res.length * 100).toFixed(1)}%（直连${okDirect}/代理${okProxy}/不可达${fail}）`);
  process.exit(0);
})().catch((e) => { console.error('验证失败:', e); process.exit(1); });
