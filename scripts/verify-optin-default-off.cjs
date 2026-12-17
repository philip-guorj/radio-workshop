/**
 * 验证：勾选框默认不勾 + 新文案「接收所购包的更新通知（可选）」
 */
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');
const BASE = process.env.RW_BASE || 'http://127.0.0.1:8099';

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  });
  const page = await (await browser.newContext()).newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  const out = [];
  const ok = (c, l, e) => out.push((c ? '✅ ' : '❌ ') + l + (e ? ' → ' + e : ''));

  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  const add = page.locator('#grid .btn').filter({ hasText: /免费加购|Add free/ }).first();
  await add.waitFor({ state: 'visible', timeout: 20000 });
  await add.click();
  await page.waitForTimeout(500);
  await page.click('#cart-bar-open');
  await page.waitForSelector('#notify-optin', { state: 'visible', timeout: 10000 });

  ok(!(await page.locator('#notify-optin').isChecked()), '默认不勾选');

  const label = await page.locator('.optin-row').innerText();
  ok(/接收所购包的更新通知（可选）/.test(label), '中文文案已更新', label.trim());

  // 英文（购物车抽屉遮住头部按钮，直接派发点击）
  await page.evaluate(() => document.querySelector('#lang-toggle button[data-lang="en"]').click());
  await page.waitForTimeout(400);
  const labelEn = await page.locator('.optin-row').innerText();
  ok(/\(optional\)/.test(labelEn), '英文文案已更新', labelEn.trim());
  await page.evaluate(() => document.querySelector('#lang-toggle button[data-lang="zh"]').click());
  await page.waitForTimeout(300);

  // 不勾选直接下单，确认请求体 false
  const captured = [];
  await page.route('**/api/checkout', async (r) => {
    captured.push(JSON.parse(r.request().postData() || '{}'));
    await r.continue();
  });
  await page.click('#checkout-btn');
  await page.waitForSelector('#upd-bar:not([hidden])', { timeout: 20000 });
  await page.waitForTimeout(1200);
  ok(captured.length > 0 && captured[0].notifyOptIn === false,
    '默认不勾时下单 notifyOptIn=false', JSON.stringify(captured[0] || {}));

  const bar = await page.locator('#upd-bar').innerText();
  // 设计已改为「页面内直接开通」，不再是「去 App 开通」的文字指路
  const hasEnableBtn = await page.locator('#upd-bar .optin-enable').count();
  ok(/未开启更新通知/.test(bar) && hasEnableBtn === 1, '未开启提示含可点的开通入口',
    bar.replace(/\n/g, ' | ').slice(0, 80));

  // 勾选后下单
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  const add2 = page.locator('#grid .btn').filter({ hasText: /免费加购|Add free/ }).first();
  await add2.waitFor({ state: 'visible', timeout: 20000 });
  await add2.click();
  await page.waitForTimeout(400);
  await page.click('#cart-bar-open');
  await page.locator('#notify-optin').check();
  captured.length = 0;
  await page.click('#checkout-btn');
  await page.waitForSelector('#upd-bar:not([hidden])', { timeout: 20000 });
  await page.waitForTimeout(1000);
  ok(captured.length > 0 && captured[0].notifyOptIn === true,
    '主动勾选后下单 notifyOptIn=true', JSON.stringify(captured[0] || {}));
  const bar2 = await page.locator('#upd-bar').innerText();
  ok(!/未开启更新通知/.test(bar2), '已勾选不显示未开启提示');

  ok(errs.length === 0, '无 JS 报错', errs.join(' ; '));
  console.log(out.join('\n'));
  await browser.close();
  process.exit(out.every((l) => l.startsWith('✅')) ? 0 : 1);
})();
