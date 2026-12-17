/**
 * 协议页拆分验证
 *
 * 1. terms.html / privacy.html 各自 200 且返回 HTML
 * 2. 两页内容互不包含（用户协议不含隐私政策章节，反之亦然）
 * 3. 两页均保留中英双语与语言切换
 * 4. legal.html 变为索引页，链接指向两个新页面
 * 5. 旧链接 user-agreement.html / privacy-policy.html 跳转到新页面
 * 6. 语言切换可用、无 JS 报错
 * 7. App 内入口 URL 指向新页面（读 settings.js 常量）
 */
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');
const BASE = process.env.RW_BASE || 'http://127.0.0.1:8124';

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  });
  const out = [];
  const ok = (c, l, e) => { out.push((c ? '✅ ' : '❌ ') + l + (e ? ' → ' + e : '')); return c; };
  const errs = [];
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });

  async function open(path) {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(path + ': ' + String(e).slice(0, 140)));
    const r = await p.goto(BASE + path, { waitUntil: 'networkidle' });
    await p.waitForTimeout(400);
    return { p, status: r && r.status() };
  }

  // 独立页面存在
  const t = await open('/terms.html');
  ok(t.status === 200, 'terms.html 可访问', 'HTTP ' + t.status);
  const pr = await open('/privacy.html');
  ok(pr.status === 200, 'privacy.html 可访问', 'HTTP ' + pr.status);

  const tInfo = await t.p.evaluate(() => ({
    title: document.title,
    h1zh: document.querySelector('h1.lang-zh').textContent.trim(),
    h1en: document.querySelector('h1.lang-en').textContent.trim(),
    zhSecs: [...document.querySelectorAll('.lang-zh h2')].map((h) => h.textContent.trim()),
    enSecs: [...document.querySelectorAll('.lang-en h2')].map((h) => h.textContent.trim()),
    hasToggle: document.querySelectorAll('.lang-toggle button').length,
    cross: [...document.querySelectorAll('.lang-zh .crossnav a')].map((a) => a.getAttribute('href')),
  }));

  const pInfo = await pr.p.evaluate(() => ({
    title: document.title,
    h1zh: document.querySelector('h1.lang-zh').textContent.trim(),
    h1en: document.querySelector('h1.lang-en').textContent.trim(),
    zhSecs: [...document.querySelectorAll('.lang-zh h2')].map((h) => h.textContent.trim()),
    enSecs: [...document.querySelectorAll('.lang-en h2')].map((h) => h.textContent.trim()),
    hasToggle: document.querySelectorAll('.lang-toggle button').length,
    cross: [...document.querySelectorAll('.lang-zh .crossnav a')].map((a) => a.getAttribute('href')),
  }));

  // 标题各为单一主题
  ok(tInfo.h1zh === '用户协议' && /Terms of Service/.test(tInfo.h1en),
    'terms 页标题只讲用户协议', tInfo.h1zh + ' / ' + tInfo.h1en);
  ok(pInfo.h1zh === '隐私政策' && /Privacy Policy/.test(pInfo.h1en),
    'privacy 页标题只讲隐私政策', pInfo.h1zh + ' / ' + pInfo.h1en);
  ok(!/隐私政策/.test(tInfo.title), 'terms 页 title 不含隐私政策', tInfo.title);
  ok(!/用户协议/.test(pInfo.title), 'privacy 页 title 不含用户协议', pInfo.title);

  // 章节完整性：10 / 12
  ok(tInfo.zhSecs.length === 10 && tInfo.enSecs.length === 10,
    '用户协议 10 节中英齐全', tInfo.zhSecs.length + '/' + tInfo.enSecs.length);
  ok(pInfo.zhSecs.length === 12 && pInfo.enSecs.length === 12,
    '隐私政策 12 节中英齐全', pInfo.zhSecs.length + '/' + pInfo.enSecs.length);

  // 内容互不夹杂
  const mixed = tInfo.zhSecs.some((s) => /我们不收集|订单绑定|数据共享/.test(s))
             || pInfo.zhSecs.some((s) => /协议的接受|知识产权|免责声明|适用法律/.test(s));
  ok(!mixed, '两页内容无交叉混杂');

  // 双语切换
  ok(tInfo.hasToggle === 2 && pInfo.hasToggle === 2, '两页均有中/EN 切换器');
  const enVisible = await t.p.evaluate(() => {
    document.querySelector('.lang-toggle button#enBtn').click();
    const en = document.querySelector('.lang-en');
    const zh = document.querySelector('.lang-zh');
    return { en: getComputedStyle(en).display, zh: getComputedStyle(zh).display,
             body: document.body.className };
  });
  ok(enVisible.en !== 'none' && enVisible.zh === 'none', 'terms 页切到英文生效',
    'en=' + enVisible.en + ' zh=' + enVisible.zh);

  // 互链
  ok(tInfo.cross.some((h) => /privacy\.html/.test(h)), 'terms 页有指向隐私政策的链接');
  ok(pInfo.cross.some((h) => /terms\.html/.test(h)), 'privacy 页有指向用户协议的链接');

  // legal.html 索引页
  const idx = await open('/legal.html');
  ok(idx.status === 200, 'legal.html 仍可访问（索引页）', 'HTTP ' + idx.status);
  const idxInfo = await idx.p.evaluate(() => ({
    links: [...document.querySelectorAll('a.card')].map((a) => a.getAttribute('href')),
    h2: document.querySelectorAll('h2').length,
    text: document.body.innerText.slice(0, 60),
  }));
  ok(idxInfo.links.includes('terms.html') && idxInfo.links.includes('privacy.html'),
    '索引页同时链向两个页面', idxInfo.links.join(', '));
  ok(idxInfo.h2 === 0, '索引页不再包含协议正文', 'h2 数=' + idxInfo.h2);

  // 旧链接跳转
  for (const [old, target] of [['/user-agreement.html', 'terms.html'], ['/privacy-policy.html', 'privacy.html']]) {
    const a = await open(old);
    await a.p.waitForTimeout(900);
    const url = a.p.url();
    ok(url.endsWith('/' + target), old + ' 跳转到 ' + target, url.split('/').pop());
    await a.p.close();
  }

  // App 内常量
  const sjsPage = await ctx.newPage();
  await sjsPage.goto(BASE + '/legal.html', { waitUntil: 'domcontentloaded' });
  const APP_PREFIX = process.env.RW_APP_PREFIX || '';
  const sjs = await sjsPage.evaluate(async (prefix) => {
    const r = await fetch(prefix + '/settings.js');
    const txt = await r.text();
    return {
      eula: (txt.match(/BR_EULA_URL\s*=\s*'([^']+)'/) || [])[1],
      privacy: (txt.match(/BR_PRIVACY_URL\s*=\s*'([^']+)'/) || [])[1],
    };
  }, APP_PREFIX);
  ok(/\/terms\.html$/.test(sjs.eula || ''), 'App 用户协议指向 terms.html', sjs.eula);
  ok(/\/privacy\.html$/.test(sjs.privacy || ''), 'App 隐私政策指向 privacy.html', sjs.privacy);

  ok(errs.length === 0, '无 JS 报错', errs.join(' ; '));
  console.log(out.join('\n'));
  await browser.close();
  process.exit(out.every((l) => l.startsWith('✅')) ? 0 : 1);
})();
