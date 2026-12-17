/**
 * 「我的」页三项改动验证
 *
 * 1. 独立的「电台来源」卡片已删除，且导入卡片内的来源按钮仍在
 * 2. 「包更新」卡片位于「关于与支持」上方（相邻的前一个卡片）
 * 3. 用户协议 / 隐私政策：URL 指向 legal.html 的对应锚点；点击在 Web 端打开新窗口；
 *    legal.html 实际存在、返回 HTML，且 #terms / #privacy 能正确定位到对应章节
 * 4. 无 JS 报错
 */
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');
const BASE = process.env.RW_BASE || 'http://127.0.0.1:8123';

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  });
  const out = [];
  const ok = (c, l, e) => { out.push((c ? '✅ ' : '❌ ') + l + (e ? ' → ' + e : '')); return c; };
  const errs = [];

  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  const APP = process.env.RW_APP_PATH || '/index.html';
  await page.goto(BASE + APP + '?skipOnboarding=1', { waitUntil: 'networkidle' });
  await page.evaluate(() => {
    const o = document.getElementById('rwOnboarding'); if (o) o.style.display = 'none';
    document.querySelectorAll('.lp-overlay').forEach((x) => x.style.display = 'none');
    if (window.switchPage) window.switchPage('mine');
  });
  await page.waitForTimeout(900);

  // 1) 电台来源
  const srcCard = await page.locator('#mineSourcesCard').count();
  ok(srcCard === 0, '独立的「电台来源」卡片已删除');
  const srcBtn = await page.locator('#rwSourcesBtn').count();
  ok(srcBtn === 1, '导入卡片内的来源按钮仍保留');
  const srcText = srcBtn ? await page.locator('#rwSourcesBtn').innerText() : '';
  ok(/电台来源/.test(srcText), '按钮文案完整', srcText.slice(0, 24));

  // 2) 包更新位置：其下一个 mine-card 应为关于与支持
  const order = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('#pageMine .mine-card')]
      .filter((c) => c.offsetParent !== null || getComputedStyle(c).display !== 'none');
    const pick = (id) => cards.findIndex((c) => c.id === id);
    const notify = pick('rwNotifyCard');
    const about = pick('mineGroupAboutCard');
    return {
      notify, about,
      total: cards.length,
      nextId: notify >= 0 && cards[notify + 1] ? cards[notify + 1].id : null,
      ids: cards.map((c) => c.id || '(no-id)'),
    };
  });
  ok(order.notify >= 0 && order.about === order.notify + 1,
    '「包更新」紧邻在「关于与支持」上方',
    'notify=' + order.notify + ' about=' + order.about + ' next=' + order.nextId);

  // 3) 协议 URL 与锚点
  const urls = await page.evaluate(() => ({
    eula: window.BR_EULA_URL, privacy: window.BR_PRIVACY_URL,
  }));
  ok(/legal\.html#terms$/.test(urls.eula || ''), '用户协议 URL 指向 legal.html#terms', urls.eula);
  ok(/legal\.html#privacy$/.test(urls.privacy || ''), '隐私政策 URL 指向 legal.html#privacy', urls.privacy);

  // Web 端点击应产生新窗口（不触发下载）
  const popups = [];
  const downloads = [];
  page.on('popup', (p) => popups.push(p));
  page.on('download', (d) => downloads.push(d.suggestedFilename()));
  await page.evaluate(() => { if (window.openUserAgreement) window.openUserAgreement(); });
  await page.waitForTimeout(1500);
  ok(popups.length >= 1, 'Web 端点击打开新页面', String(popups.length));
  ok(downloads.length === 0, '点击未触发任何下载', downloads.join(','));

  // 4) legal.html 存在且锚点可定位
  const legal = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  const resp = await legal.goto((process.env.RW_LEGAL_BASE || BASE) + '/legal.html#terms', { waitUntil: 'domcontentloaded' });
  ok(resp && resp.status() === 200, 'legal.html 可访问', 'HTTP ' + (resp && resp.status()));
  ok(/<html/i.test(await legal.content()), 'legal.html 返回 HTML');
  const anchor = await legal.evaluate(() => {
    const t = document.getElementById('terms');
    const p = document.getElementById('privacy');
    return {
      hasTerms: !!t, hasPrivacy: !!p,
      termsText: t ? (t.nextElementSibling || {}).textContent : null,
      privacyText: p ? (p.nextElementSibling || {}).textContent : null,
      scrollY: Math.round(window.scrollY),
    };
  });
  ok(anchor.hasTerms && anchor.hasPrivacy, '存在 #terms / #privacy 锚点');
  ok(/用户协议/.test(anchor.termsText || ''), '#terms 定位到用户协议章节', String(anchor.termsText).slice(0, 20));
  ok(/隐私政策/.test(anchor.privacyText || ''), '#privacy 定位到隐私政策章节', String(anchor.privacyText).slice(0, 20));
  ok(anchor.scrollY > 0, '带锚点打开时页面已滚动到章节', 'scrollY=' + anchor.scrollY);

  ok(errs.length === 0, '无 JS 报错', errs.join(' ; '));
  console.log(out.join('\n'));
  console.log('\n当前「我的」页卡片顺序:', order.ids.join(' → '));
  await browser.close();
  process.exit(out.every((l) => l.startsWith('✅')) ? 0 : 1);
})();
