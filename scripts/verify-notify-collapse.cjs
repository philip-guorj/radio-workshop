/**
 * 「我的」页「包更新」默认折叠验证
 *
 * 1. 进入「我的」页时，包更新卡片正文收起（高度 0），且卡片本身可见（排除假通过）
 * 2. 卡片有折叠箭头、aria-expanded=false、标题行应用 flex 布局
 * 3. 真实点击标题行可展开，再点可收起
 * 4. 手风琴：展开包更新时其他卡片自动收起
 * 5. 程序化展开接口有效（首页横幅「查看」与深链依赖）
 * 6. 正文内容未因折叠丢失
 * 7. 无 JS 报错
 */
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');
const BASE = process.env.RW_BASE || 'http://127.0.0.1:8126';
const APP_PATH = (process.env.RW_APP_PREFIX || '') + '/index.html?skipOnboarding=1';

/** 屏蔽引导层与语言选择弹层（它们会被 JS 反复重建，需每次点击前清理） */
async function killOverlays(page) {
  await page.evaluate(() => {
    const kill = (e) => {
      e.style.setProperty('display', 'none', 'important');
      e.style.setProperty('pointer-events', 'none', 'important');
      e.style.setProperty('visibility', 'hidden', 'important');
    };
    const ob = document.getElementById('rwOnboarding'); if (ob) kill(ob);
    document.querySelectorAll('.lp-overlay').forEach(kill);
  });
}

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
  await page.goto(BASE + APP_PATH, { waitUntil: 'networkidle' });
  await page.evaluate(() => { if (window.switchPage) window.switchPage('mine'); });

  // 必须确认「我的」页真正显示：卡片整体 display:none 时正文高度同样为 0，会假通过
  await page.waitForFunction(() => {
    const el = document.getElementById('pageMine');
    return el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 200;
  }, null, { timeout: 20000 });
  await page.waitForTimeout(600);
  await killOverlays(page);

  const read = () => page.evaluate(() => {
    const card = document.getElementById('rwNotifyCard');
    const body = document.getElementById('rwNotifyBody');
    const t = card.querySelector('.mine-card-title');
    return {
      state: card.getAttribute('data-mine-collapsed'),
      bodyH: Math.round(body.getBoundingClientRect().height),
      cardH: Math.round(card.getBoundingClientRect().height),
      maxH: getComputedStyle(body).maxHeight,
      aria: t.getAttribute('aria-expanded'),
      arrowCls: (t.querySelector('.mine-card-arrow') || {}).className || '',
      pageDisplay: getComputedStyle(document.getElementById('pageMine')).display,
    };
  });

  const init = await read();
  const meta = await page.evaluate(() => {
    const card = document.getElementById('rwNotifyCard');
    const t = card.querySelector('.mine-card-title');
    return {
      hasAttr: card.hasAttribute('data-mine-collapse'),
      titleRow: t.classList.contains('mine-title-row'),
      hasArrow: !!t.querySelector('.mine-card-arrow'),
      bodyHTML: (document.getElementById('rwNotifyBody').innerHTML || '').length,
    };
  });

  ok(init.pageDisplay !== 'none' && init.cardH > 30,
    '前置：卡片确实可见（排除 display:none 造成的假通过）',
    'page=' + init.pageDisplay + ' cardH=' + init.cardH + 'px');
  ok(meta.hasAttr, '包更新卡片已纳入折叠体系');
  ok(init.state === '1', '初始状态为收起', 'data-mine-collapsed=' + init.state);
  ok(init.bodyH === 0, '正文高度为 0', init.bodyH + 'px');
  ok(init.maxH === '0px', 'max-height 为 0', init.maxH);
  ok(init.aria === 'false', 'aria-expanded=false', String(init.aria));
  ok(meta.hasArrow, '标题行有折叠箭头');
  ok(meta.titleRow, '标题行应用 mine-title-row 布局');
  ok(meta.bodyHTML > 0, '正文内容仍存在（未清空）', meta.bodyHTML + ' 字符');

  // 真实点击展开
  await killOverlays(page);
  await page.locator('#rwNotifyCard .mine-card-title').click();
  await page.waitForTimeout(700);
  const expanded = await read();
  ok(expanded.state === '0', '真实点击后状态变为展开', 'data-mine-collapsed=' + expanded.state);
  ok(expanded.bodyH > 20, '展开后正文可见', expanded.bodyH + 'px');
  ok(expanded.aria === 'true', 'aria-expanded=true', String(expanded.aria));
  ok(/open/.test(expanded.arrowCls), '箭头旋转为展开态', expanded.arrowCls);

  // 再点收起
  await killOverlays(page);
  await page.locator('#rwNotifyCard .mine-card-title').click();
  await page.waitForTimeout(700);
  const recollapsed = await read();
  ok(recollapsed.bodyH === 0, '再次点击可收起', recollapsed.bodyH + 'px');

  // 手风琴：先展开另一张卡片
  await killOverlays(page);
  const otherId = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('#pageMine .mine-card[data-mine-collapse]')]
      .filter((c) => c.id !== 'rwNotifyCard' && c.getBoundingClientRect().height > 20);
    if (!cards.length) return null;
    cards[0].querySelector('.mine-card-title').click();
    return cards[0].id;
  });
  await page.waitForTimeout(700);
  const otherBefore = await page.evaluate((id) => {
    const c = id && document.getElementById(id);
    return c ? c.getAttribute('data-mine-collapsed') : null;
  }, otherId);
  ok(otherBefore === '0', '前置：另一张卡片已展开', (otherId || '-') + ' → ' + otherBefore);

  await killOverlays(page);
  await page.locator('#rwNotifyCard .mine-card-title').click();
  await page.waitForTimeout(700);
  const acc = await page.evaluate((id) => ({
    notify: document.getElementById('rwNotifyCard').getAttribute('data-mine-collapsed'),
    other: id ? document.getElementById(id).getAttribute('data-mine-collapsed') : null,
  }), otherId);
  ok(acc.notify === '0' && acc.other === '1',
    '展开包更新时其他卡片自动收起（手风琴一致）', JSON.stringify(acc));

  // 程序化展开接口（横幅「查看」/ 深链依赖）
  const prog = await page.evaluate(() => {
    const has = typeof window._mineCollapseExpand === 'function';
    const card = document.getElementById('rwNotifyCard');
    card.setAttribute('data-mine-collapsed', '1');
    const r = has ? window._mineCollapseExpand('rwNotifyCard') : null;
    return { has, r, state: card.getAttribute('data-mine-collapsed') };
  });
  ok(prog.has && prog.r === true && prog.state === '0',
    '程序化展开接口有效', JSON.stringify(prog));

  // 未绑定订单时，展开后应看到绑定输入框（内容完整性）
  const bodyText = await page.evaluate(() => document.getElementById('rwNotifyBody').innerText.trim().slice(0, 40));
  ok(bodyText.length > 0, '展开后正文有实际内容', bodyText);

  ok(errs.length === 0, '无 JS 报错', errs.join(' ; '));

  console.log(out.join('\n'));
  await browser.close();
  process.exit(out.every((l) => l.startsWith('✅')) ? 0 : 1);
})();
