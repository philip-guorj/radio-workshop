/**
 * 「导入电台清单」本地电台数量标识验证
 *
 * 1. 标题行有常驻数量徽标，无需展开即可见
 * 2. 数量与 LocalDB.count() 一致，且带千分位
 * 3. 0 台时显示 0 且用弱化样式（is-empty）
 * 4. 语言切换后数量不丢失，且随语言本地化
 * 5. 切换语言不会退化成「加载中…」（历史缺陷回归）
 * 6. 徽标与文案、箭头无重叠，小屏 320px 也不挤
 * 7. 正文统计行同步更新
 * 8. 无 JS 报错
 */
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');
const BASE = process.env.RW_BASE || 'http://127.0.0.1:8129';
const APP_PATH = (process.env.RW_APP_PREFIX || '') + '/index.html?skipOnboarding=1';

async function boot(browser, width = 390) {
  const page = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 150)));
  await page.goto(BASE + APP_PATH, { waitUntil: 'networkidle' });
  // LocalDB（sqlite 适配层）偶发初始化较慢：失败则重载一次，避免测试误判
  try {
    await page.waitForFunction(() => !!window.LocalDB, null, { timeout: 15000 });
  } catch (e) {
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => !!window.LocalDB, null, { timeout: 25000 });
  }
  await page.evaluate(() => { if (window.switchPage) window.switchPage('mine'); });
  await page.waitForFunction(() => {
    const el = document.getElementById('pageMine');
    return el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 200;
  }, null, { timeout: 20000 });
  await page.waitForTimeout(900);
  return { page, errs };
}

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  });
  const out = [];
  const ok = (c, l, e) => { out.push((c ? '✅ ' : '❌ ') + l + (e ? ' → ' + e : '')); return c; };
  const noZh = (s) => !/[\u4e00-\u9fa5]/.test(s || '');

  // ── 空库 ──
  const { page, errs } = await boot(browser);
  await page.evaluate(() => { window.LocalDB.count = () => Promise.resolve(0); window.rwRefreshStats(); });
  await page.waitForTimeout(300);
  const zero = await page.evaluate(() => {
    const el = document.getElementById('rwImportCount');
    const r = el.getBoundingClientRect();
    return { text: el.textContent.trim(), w: Math.round(r.width), cls: el.className,
             body: (document.getElementById('rwImportStats') || {}).textContent.trim() };
  });
  ok(zero.text === '0 台', '空库显示 0 台', zero.text);
  ok(zero.w > 0, '空库时徽标仍可见（不隐藏）', zero.w + 'px');
  ok(/is-empty/.test(zero.cls), '空库使用弱化样式', zero.cls);

  // ── 非零 + 千分位 ──
  await page.evaluate(() => { window.LocalDB.count = () => Promise.resolve(46992); window.rwRefreshStats(); });
  await page.waitForTimeout(300);
  const big = await page.evaluate(() => {
    const el = document.getElementById('rwImportCount');
    return { text: el.textContent.trim(), aria: el.getAttribute('aria-label'),
             body: (document.getElementById('rwImportStats') || {}).textContent.trim(),
             isEmptyCls: /is-empty/.test(el.className) };
  });
  ok(big.text === '46,992 台', '数量与 LocalDB 一致且带千分位', big.text);
  ok(!big.isEmptyCls, '非空库不使用弱化样式');
  ok(big.body.includes('46,992'), '正文统计行同步更新', big.body);
  ok(/46,992/.test(big.aria || ''), 'aria-label 含数量（读屏可读）', big.aria);

  // ── 语言切换：不丢数字、本地化、不退化为加载中 ──
  await page.evaluate(() => window.setLanguage && window.setLanguage('en'));
  await page.waitForTimeout(700);
  const en = await page.evaluate(() => ({
    badge: document.getElementById('rwImportCount').textContent.trim(),
    body: (document.getElementById('rwImportStats') || {}).textContent.trim(),
  }));
  ok(/46,992/.test(en.badge), '切英文后数量不丢失', en.badge);
  ok(noZh(en.badge) && /stations/i.test(en.badge), '徽标已本地化为英文', en.badge);
  ok(!/loading/i.test(en.badge) && !/loading/i.test(en.body), '未退化为「加载中…」（历史缺陷回归）',
    en.badge + ' | ' + en.body);
  ok(noZh(en.body), '正文统计行已本地化', en.body);

  await page.evaluate(() => window.setLanguage && window.setLanguage('zh'));
  await page.waitForTimeout(700);
  const backZh = await page.evaluate(() => document.getElementById('rwImportCount').textContent.trim());
  ok(/46,992/.test(backZh) && /台/.test(backZh), '切回中文恢复且数量保留', backZh);

  // ── 布局：320px 不重叠 ──
  const geo = await page.evaluate(() => {
    const t = document.querySelector('#rwImportCard .mine-card-title');
    const bb = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, cy: r.top + r.height / 2 }; };
    const main = bb(t.querySelector('.mine-acct-main'));
    const badge = bb(document.getElementById('rwImportCount'));
    const arrow = bb(t.querySelector('.mine-card-arrow'));
    return {
      overlapMB: main.r > badge.l + 0.5,
      overlapBA: badge.r > arrow.l + 0.5,
      gapMB: Math.round(badge.l - main.r),
      gapBA: Math.round(arrow.l - badge.r),
      sameLine: Math.abs(main.cy - badge.cy) < 12,
    };
  });
  ok(!geo.overlapMB && !geo.overlapBA, '徽标与文案/箭头无重叠', JSON.stringify(geo));
  ok(geo.gapMB >= 4 && geo.gapBA >= 4, '徽标两侧有留白', 'gap ' + geo.gapMB + '/' + geo.gapBA);
  ok(geo.sameLine, '徽标与标题同一行（不换行）');

  const { page: p320, errs: e320 } = await boot(browser, 320);
  await p320.evaluate(() => { window.LocalDB.count = () => Promise.resolve(46992); window.rwRefreshStats(); });
  await p320.waitForTimeout(300);
  const narrow = await p320.evaluate(() => {
    const t = document.querySelector('#rwImportCard .mine-card-title');
    const bb = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right }; };
    const main = bb(t.querySelector('.mine-acct-main'));
    const badge = bb(document.getElementById('rwImportCount'));
    return { overlap: main.r > badge.l + 0.5, text: document.getElementById('rwImportCount').textContent.trim() };
  });
  ok(!narrow.overlap, '320px 小屏不重叠', narrow.text);

  const allErrs = errs.concat(e320);
  ok(allErrs.length === 0, '无 JS 报错', allErrs.join(' ; '));

  console.log(out.join('\n'));
  await browser.close();
  process.exit(out.every((l) => l.startsWith('✅')) ? 0 : 1);
})();
