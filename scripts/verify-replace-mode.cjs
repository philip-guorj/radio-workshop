/**
 * 判别实验：验证「更新」走 REPLACE 覆盖，而不是被 UNIQUE 去重静默跳过。
 *
 * 方法：同一订单连续更新两次。
 *   - 若走 IGNORE（旧行为）：第二次 added = 0（全部被唯一索引忽略）
 *   - 若走 REPLACE（新行为）：第二次 added 仍等于包内台数（整批重写）
 */
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');
const APP = 'http://127.0.0.1:8123/index.html?skipOnboarding=1';
const LOCAL = 'http://127.0.0.1:8099';

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--no-sandbox'],
  });
  const page = await (await browser.newContext()).newPage();
  await page.route('**/radioworkshop.ccbreeze.cloud/**', async (route) => {
    const req = route.request();
    const target = req.url().replace(/^https:\/\/radioworkshop\.ccbreeze\.cloud/, LOCAL);
    const resp = await fetch(target, {
      method: req.method(),
      headers: { 'Content-Type': req.headers()['content-type'] || 'application/json' },
      body: req.method() === 'POST' ? req.postData() : undefined,
    });
    await route.fulfill({ status: resp.status, contentType: resp.headers.get('content-type') || 'application/json', body: await resp.text() });
  });
  await page.goto(APP, { waitUntil: 'networkidle' });
  await page.evaluate(() => {
    var ob = document.getElementById('rwOnboarding');
    if (ob) ob.style.display = 'none';
    if (window.switchPage) window.switchPage('mine');
  });

  const runOnce = () => page.evaluate(async () => {
    const r = await fetch('https://radioworkshop.ccbreeze.cloud/api/app/bind', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: 'RWTEST-0001' }),
    }).then((x) => x.json());
    const txt = await fetch('https://radioworkshop.ccbreeze.cloud/download/tokpaid01?fmt=json').then((x) => x.text());
    return window.rwImportStations(txt, 'country-us.json', { replace: true });
  });

  const first = await runOnce();
  const second = await runOnce();
  const total = await page.evaluate(() => window.LocalDB.count());

  console.log('第 1 次导入:', JSON.stringify(first));
  console.log('第 2 次导入:', JSON.stringify(second));
  console.log('库内总数:', total);

  const pass = second.added > 0 && first.added === second.added;
  console.log((pass ? '✅' : '❌') + ' 第二次仍整批覆盖（REPLACE 生效，未被去重跳过）');
  await browser.close();
  process.exit(pass ? 0 : 1);
})();
