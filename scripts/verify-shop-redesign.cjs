/**
 * 商店首屏与卡片改造验证
 *
 * A 组（首屏重组）
 *   A1 手机首屏内可见卡片 ≥ 1 且价格可见
 *   A2 首屏有主张标题与主按钮
 *   A3 默认高亮 chip = 全部，卡片数 > 3
 *   A4 分批：初始 24 张 → 点「显示更多」→ 48 张
 *   A5 切换分类后分批重置回 24
 *   A6 信任块已移到商品之后
 *   A7 价目为分档小卡（4 档），不再是单行长文本
 * B 组（卡片重做）
 *   B1 价格字号 ≥ 22px 且 >= 标题字号
 *   B2 台数为卡片内大号数字
 *   B3 每张卡有 data-group 且左侧色条非透明
 *   B4 标题/描述最多 2 行
 * 通用
 *   C1 明暗两主题下价格与卡片背景对比可读
 *   C2 无 JS 报错
 */
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');
const BASE = process.env.RW_BASE || 'http://127.0.0.1:8099';

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  });
  const out = [];
  const ok = (c, l, e) => { out.push((c ? '✅ ' : '❌ ') + l + (e ? ' → ' + e : '')); return c; };
  const errs = [];

  // ── 手机视口 ──
  const m = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await m.addInitScript(() => localStorage.setItem('rw-theme', 'dark'));
  m.on('pageerror', (e) => errs.push('mobile: ' + String(e).slice(0, 140)));
  await m.goto(BASE + '/', { waitUntil: 'networkidle' });
  await m.waitForTimeout(1600);

  const mob = await m.evaluate(() => {
    const vh = window.innerHeight;
    const cards = [...document.querySelectorAll('#grid .card')];
    const inFold = cards.filter((c) => c.getBoundingClientRect().top < vh);
    const priceInFold = [...document.querySelectorAll('#grid .price')]
      .some((p) => p.getBoundingClientRect().bottom < vh && p.getBoundingClientRect().top > 0);
    return {
      vh, total: cards.length, inFold: inFold.length, priceInFold,
      heroH2: (document.querySelector('.hero h2') || {}).textContent,
      heroCta: (document.querySelector('#hero-cta') || {}).textContent,
      heroStats: [...document.querySelectorAll('.hero-stat b')].map((b) => b.textContent),
      activeChip: (document.querySelector('.chip.active') || {}).textContent,
      tiers: document.querySelectorAll('.tier').length,
      pricingNoteLeft: document.querySelectorAll('.pricing-note').length,
    };
  });

  ok(mob.inFold >= 1, 'A1 手机首屏可见商品卡', mob.inFold + ' 张（视口 ' + mob.vh + '）');
  ok(mob.priceInFold, 'A1 手机首屏可见价格');
  ok(/电台清单/.test(mob.heroH2 || ''), 'A2 首屏主张标题', mob.heroH2);
  ok(/浏览\s*\d+\s*个电台包/.test(mob.heroCta || ''), 'A2 主按钮含真实包数', mob.heroCta);
  ok(mob.heroStats.length === 4, 'A2 数字锚点 4 个', JSON.stringify(mob.heroStats));
  ok(/全部/.test(mob.activeChip || ''), 'A3 默认高亮为「全部」', mob.activeChip);
  ok(mob.total === 24, 'A4 初始渲染 24 张', mob.total + ' 张');
  ok(mob.tiers === 4, 'A7 价目分档 4 张', mob.tiers + ' 张');
  ok(mob.pricingNoteLeft === 0, 'A7 旧的单行价目文本已移除');

  // A4 加载更多
  const moreBtn = m.locator('#load-more-wrap .btn');
  const moreTxt = await moreBtn.count() ? await moreBtn.innerText() : '';
  ok(/显示更多/.test(moreTxt), 'A4 有「显示更多」按钮', moreTxt);
  if (await moreBtn.count()) {
    await moreBtn.click();
    await m.waitForTimeout(700);
    const after = await m.locator('#grid .card').count();
    ok(after === 48, 'A4 点击后增至 48 张', after + ' 张');
  }

  // A5 切换分类重置
  await m.locator('.chip').filter({ hasText: /音乐/ }).first().click();
  await m.waitForTimeout(600);
  const afterSwitch = await m.locator('#grid .card').count();
  const allChip = await m.locator('.chip').filter({ hasText: /全部/ }).first().innerText();
  const musicCount = parseInt((allChip.match(/\d+/) || [0])[0], 10);
  ok(afterSwitch <= 24, 'A5 切换分类后分批重置', afterSwitch + ' 张');

  // ── B 组：卡片度量 ──
  const card = await m.evaluate(() => {
    const c = document.querySelector('#grid .card');
    if (!c) return null;
    const cs = getComputedStyle(c);
    const before = getComputedStyle(c, '::before');
    const h3 = c.querySelector('h3');
    const pr = c.querySelector('.price');
    const st = c.querySelector('.card-stations');
    const desc = c.querySelector('.desc');
    return {
      group: c.getAttribute('data-group'),
      barColor: before.backgroundColor,
      barWidth: before.width,
      priceSize: parseFloat(getComputedStyle(pr).fontSize),
      titleSize: parseFloat(getComputedStyle(h3).fontSize),
      stationSize: st ? parseFloat(getComputedStyle(st).fontSize) : 0,
      stationText: st ? st.textContent : '',
      titleClamp: getComputedStyle(h3).webkitLineClamp,
      descClamp: desc ? getComputedStyle(desc).webkitLineClamp : '',
      cardH: Math.round(c.getBoundingClientRect().height),
    };
  });

  ok(!!card && !!card.group, 'B3 卡片带 data-group', card && card.group);
  ok(!!card && card.barColor !== 'rgba(0, 0, 0, 0)' && parseFloat(card.barWidth) >= 3,
    'B3 左侧色条已渲染', card && (card.barColor + ' ' + card.barWidth));
  ok(!!card && card.priceSize >= 22, 'B1 价格字号 ≥ 22px', card && card.priceSize + 'px');
  ok(!!card && card.priceSize > card.titleSize, 'B1 价格大于标题字号',
    card && card.priceSize + ' vs ' + card.titleSize);
  ok(!!card && card.stationSize >= 17, 'B2 台数为大号数字', card && card.stationSize + 'px ' + card.stationText);
  ok(!!card && card.titleClamp === '2', 'B4 标题限 2 行', card && card.titleClamp);
  ok(!!card && card.descClamp === '1', 'B4 手机描述限 1 行（让价格进首屏）', card && card.descClamp);

  // ── C1 明暗对比 ──
  const contrast = await m.evaluate(() => {
    function lum(rgb) {
      const m = rgb.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number).map((v) => {
        v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2];
    }
    const c = document.querySelector('#grid .card');
    const pr = c.querySelector('.price');
    const h3 = c.querySelector('h3');
    const bg = getComputedStyle(c).backgroundColor;
    const res = {};
    [[ 'price', pr ], [ 'title', h3 ]].forEach(([k, el]) => {
      const fg = getComputedStyle(el).color;
      const a = lum(fg), b = lum(bg);
      res[k] = +(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2));
    });
    return res;
  });
  const themeAttr = await m.evaluate(() => document.documentElement.getAttribute('data-theme'));
  ok(themeAttr === 'dark', 'C1 暗色主题已生效', String(themeAttr));
  ok(contrast.price >= 4.5, 'C1 暗色主题价格对比度 ≥ 4.5', contrast.price + ':1');
  ok(contrast.title >= 4.5, 'C1 暗色主题标题对比度 ≥ 4.5', contrast.title + ':1');

  // 切浅色再测
  const m2 = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  m2.on('pageerror', (e) => errs.push('light: ' + String(e).slice(0, 140)));
  await m2.addInitScript(() => localStorage.setItem('rw-theme', 'light'));
  await m2.goto(BASE + '/', { waitUntil: 'networkidle' });
  await m2.waitForTimeout(1500);
  const contrastLight = await m2.evaluate(() => {
    function lum(rgb) {
      const m = rgb.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number).map((v) => {
        v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2];
    }
    const c = document.querySelector('#grid .card');
    const pr = c.querySelector('.price');
    const cat = c.querySelector('.cat');
    const bg = getComputedStyle(c).backgroundColor;
    const f = (el) => {
      const a = lum(getComputedStyle(el).color), b = lum(bg);
      return +(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2));
    };
    const cards = [...document.querySelectorAll('#grid .card')];
    return { price: f(pr), cat: f(cat), groups: cards.map((x) => x.getAttribute('data-group')),
      bar: getComputedStyle(cards[0], '::before').backgroundColor };
  });
  const lightAttr = await m2.evaluate(() => document.documentElement.getAttribute('data-theme'));
  ok(lightAttr === 'light', 'C1 浅色主题已生效', String(lightAttr));
  ok(contrastLight.price >= 4.5, 'C1 浅色主题价格对比度 ≥ 4.5', contrastLight.price + ':1');

  // 桌面：描述恢复 2 行，且首屏 3 张卡可见
  const d = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await d.goto(BASE + '/', { waitUntil: 'networkidle' });
  await d.waitForTimeout(1500);
  const desk = await d.evaluate(() => {
    const vh = window.innerHeight;
    const cards = [...document.querySelectorAll('#grid .card')];
    return {
      inFold: cards.filter((c) => c.getBoundingClientRect().top < vh).length,
      priceInFold: [...document.querySelectorAll('#grid .price')]
        .some((p) => p.getBoundingClientRect().bottom < vh),
      descClamp: getComputedStyle(document.querySelector('#grid .desc')).webkitLineClamp,
      cols: getComputedStyle(document.querySelector('#grid')).gridTemplateColumns.split(' ').length,
    };
  });
  ok(desk.inFold >= 3, 'A1 桌面首屏 ≥ 3 张卡', desk.inFold + ' 张');
  ok(desk.priceInFold, 'A1 桌面首屏价格可见');
  ok(desk.descClamp === '2', 'B4 桌面描述恢复 2 行', desk.descClamp);
  ok(desk.cols >= 2, '网格桌面多列', desk.cols + ' 列');
  ok(new Set(contrastLight.groups).size > 1, 'B3 多分组色条有区分',
    [...new Set(contrastLight.groups)].join(', '));

  ok(errs.length === 0, 'C2 无 JS 报错', errs.join(' ; '));

  console.log(out.join('\n'));
  console.log('\n卡片高度:', card ? card.cardH + 'px' : '-', '| 手机首屏卡片:', mob.inFold);
  await browser.close();
  process.exit(out.every((l) => l.startsWith('✅')) ? 0 : 1);
})();
