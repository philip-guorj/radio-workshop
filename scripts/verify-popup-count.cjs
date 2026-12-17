/**
 * 弹窗显示本地电台数量 — 验证
 *
 * 覆盖两处弹窗：
 *   A. 「电台来源」面板（settings.js showSourcesPanel）+ 内联兜底面板（rw-local.js）
 *   B. 导入进度浮窗（rwImportProgress）：导入前显示当前量，结束后显示「原有 → 导入后（增量）」
 *
 * 断言项：
 *   A1 主面板显示数量且数值正确（含千分位）
 *   A2 空库时显示 0 台的空态文案
 *   A3 内联兜底面板同样显示数量（CSS 缺失时不能没有）
 *   A4 英文界面下两个面板均为英文
 *   B1 浮层打开期间显示「本地电台库：N 台」（基线）
 *   B2 成功后显示「N → M 台（+K）」
 *   B3 取消后同样显示前后对比，不显示为 0
 *   B4 零增量显示 ±0 而非 +0
 *   B5 失败时只回显当前量，不写成 N → N
 *   B6 英文界面下浮层为英文
 *   B7 无 JS 报错
 */
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');
const BASE = process.env.RW_BASE || 'http://127.0.0.1:8131';
const APP_PATH = (process.env.RW_APP_PREFIX || '') + '/index.html?skipOnboarding=1';

const noZh = (s) => !/[\u4e00-\u9fa5]/.test(s || '');

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  });
  const out = [];
  const ok = (c, l, e) => { out.push((c ? '✅ ' : '❌ ') + l + (e ? ' → ' + e : '')); return c; };
  const errs = [];

  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 140)));
  await page.goto(BASE + APP_PATH, { waitUntil: 'networkidle' });
  try {
    await page.waitForFunction(() => !!window.LocalDB, null, { timeout: 15000 });
  } catch (e) {
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => !!window.LocalDB, null, { timeout: 25000 });
  }
  await page.evaluate(() => { if (window.switchPage) window.switchPage('mine'); });
  await page.waitForTimeout(800);

  const closePanels = async () => page.evaluate(() => {
    document.querySelectorAll('.help-overlay').forEach((o) => o.remove());
    document.querySelectorAll('[data-rw-src-inline]').forEach((o) => o.remove());
  });

  // ── A1 主面板 ──
  await page.evaluate(() => { window.LocalDB.count = () => Promise.resolve(46992); window.rwOpenSourcesSmart(); });
  await page.waitForTimeout(700);
  const a1 = await page.evaluate(() => {
    const el = document.getElementById('rwSrcLocalCount');
    return { text: el ? el.textContent.trim() : '(缺失)', vis: el ? el.getBoundingClientRect().height > 0 : false };
  });
  ok(a1.vis && a1.text.includes('46,992'), '来源面板显示数量且带千分位', a1.text);
  await closePanels();

  // ── A2 空库 ──
  await page.evaluate(() => { window.LocalDB.count = () => Promise.resolve(0); window.rwOpenSourcesSmart(); });
  await page.waitForTimeout(700);
  const a2 = await page.evaluate(() => (document.getElementById('rwSrcLocalCount') || {}).textContent.trim());
  ok(/0\s*台/.test(a2) && /导入/.test(a2), '空库时显示 0 台空态文案', a2);
  await closePanels();

  // ── A3 内联兜底面板 ──
  await page.evaluate(() => { window.LocalDB.count = () => Promise.resolve(12345); window.rwBuildInlineSourcesPanel(); });
  await page.waitForTimeout(700);
  const a3 = await page.evaluate(() => {
    const el = document.getElementById('rwSrcLocalCountInline');
    return { text: el ? el.textContent.trim() : '(缺失)', vis: el ? el.getBoundingClientRect().height > 0 : false };
  });
  ok(a3.vis && a3.text.includes('12,345'), '内联兜底面板也显示数量', a3.text);
  await closePanels();

  // ── A4 英文 ──
  await page.evaluate(() => { window.setLanguage('en'); window.LocalDB.count = () => Promise.resolve(46992); });
  await page.waitForTimeout(600);
  await page.evaluate(() => window.rwOpenSourcesSmart());
  await page.waitForTimeout(700);
  const a4 = await page.evaluate(() => (document.getElementById('rwSrcLocalCount') || {}).textContent.trim());
  ok(noZh(a4) && /stations/i.test(a4), '来源面板英文已本地化', a4);
  await closePanels();
  await page.evaluate(() => window.setLanguage('zh'));
  await page.waitForTimeout(500);

  // ── B 浮层 ──
  /** 跑一轮导入；beforeCnt/afterCnt 为 LocalDB.count 的两次返回值 */
  async function runImport({ before, after, mode }) {
    await page.evaluate(({ before, after, mode }) => {
      let n = 0;
      window.LocalDB.count = () => { n++; return Promise.resolve(n === 1 ? before : after); };
      window.rwImportStations = () => new Promise((res, rej) => {
        setTimeout(() => {
          if (mode === 'error') return rej(new Error('模拟解析失败'));
          setTimeout(() => res(mode === 'cancel'
            ? { added: 0, skipped: 0, total: 600, cancelled: true }
            : { added: 2000, skipped: 0, total: 2000 }), 220);
        }, 320);   // > 220ms，确保浮层真的亮出（否则走「不弹浮层」快速路径）
      });
    }, { before, after, mode });
    await page.evaluate(() => { window.rwHandleImportText('x', 'test.m3u8').catch(() => {}); });
  }
  const readProg = () => page.evaluate(() => ({
    shown: (() => { const o = document.getElementById('rwImportProgress'); return o ? !o.hidden : false; })(),
    base: (document.getElementById('rwProgBase') || {}).textContent.trim(),
    title: (document.getElementById('rwProgTitle') || {}).textContent.trim(),
  }));
  const hideProg = async () => {
    await page.evaluate(() => {
      const o = document.getElementById('rwImportProgress');
      if (o) { o.hidden = true; o.classList.remove('show'); }
    });
    await page.waitForTimeout(200);
  };

  // B1 打开期间的基线
  await runImport({ before: 1000, after: 3000, mode: 'ok' });
  await page.waitForTimeout(400);
  const b1 = await readProg();
  ok(b1.shown && /1,000/.test(b1.base) && !/→/.test(b1.base), '浮层打开期间显示导入前基线', b1.base);

  // B2 成功后的前后对比
  await page.waitForTimeout(900);
  const b2 = await readProg();
  ok(b2.shown && /1,000\s*→\s*3,000/.test(b2.base) && /\+2,000/.test(b2.base),
    '成功后显示「原有 → 导入后（+增量）」', b2.base);
  await hideProg();

  // B3 取消
  await runImport({ before: 500, after: 800, mode: 'cancel' });
  await page.waitForTimeout(1100);
  const b3 = await readProg();
  ok(/500\s*→\s*800/.test(b3.base) && /\+300/.test(b3.base), '取消后仍显示前后对比', b3.base + ' / ' + b3.title);
  await hideProg();

  // B4 零增量
  await runImport({ before: 2000, after: 2000, mode: 'ok' });
  await page.waitForTimeout(1100);
  const b4 = await readProg();
  ok(/±0/.test(b4.base), '零增量显示 ±0（非 +0）', b4.base);
  await hideProg();

  // B5 失败
  await runImport({ before: 1500, after: 1500, mode: 'error' });
  await page.waitForTimeout(1100);
  const b5 = await readProg();
  ok(/1,500/.test(b5.base) && !/→/.test(b5.base), '失败时只回显当前量，不写成 N → N', b5.base + ' / ' + b5.title);
  await hideProg();

  // B6 英文
  await page.evaluate(() => window.setLanguage('en'));
  await page.waitForTimeout(600);
  await runImport({ before: 1000, after: 3000, mode: 'ok' });
  await page.waitForTimeout(1200);
  const b6 = await readProg();
  ok(noZh(b6.base) && /stations/i.test(b6.base), '浮层英文已本地化', b6.base);
  await hideProg();
  await page.evaluate(() => window.setLanguage('zh'));

  ok(errs.length === 0, '无 JS 报错', errs.slice(0, 3).join(' ; '));

  console.log(out.join('\n'));
  await browser.close();
  process.exit(out.every((l) => l.startsWith('✅')) ? 0 : 1);
})();
