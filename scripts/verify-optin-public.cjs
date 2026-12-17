/**
 * 公网回归：结账页授权勾选 + 下载页「未开启」提示 + 版本清单
 */
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');
const BASE = 'https://radioworkshop.ccbreeze.cloud';

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  });
  const page = await (await browser.newContext()).newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  const out = [];
  const ok = (c, l, e) => { out.push((c ? '✅ ' : '❌ ') + l + (e ? ' → ' + e : '')); };

  await page.goto(BASE + '/', { waitUntil: 'networkidle' });

  // 加购 → 开面板
  const add = page.locator('#grid .btn').filter({ hasText: /免费加购|Add free/ }).first();
  await add.waitFor({ state: 'visible', timeout: 20000 });
  await add.click();
  await page.waitForTimeout(500);
  await page.click('#cart-bar-open');
  await page.waitForSelector('#notify-optin', { state: 'visible', timeout: 10000 });

  ok(await page.locator('#notify-optin').isChecked(), '公网：勾选框存在且默认勾选');

  const label = await page.locator('.optin-row').innerText();
  ok(/允许接收所购包的更新通知/.test(label), '公网：勾选文案正确', label.slice(0, 30));

  const note = await page.locator('.optin-note').innerText();
  ok(/随时可.*关闭|包更新/.test(note), '公网：含可关闭说明', note.slice(0, 40));

  // 取消勾选 → 下单（免费包，0 元，直接 paid）→ 下载页应显示「未开启」
  await page.locator('#notify-optin').uncheck();
  await page.click('#checkout-btn');
  await page.waitForSelector('#upd-bar:not([hidden])', { timeout: 20000 });
  await page.waitForTimeout(1200);
  const bar = await page.locator('#upd-bar').innerText();
  ok(/未开启更新通知/.test(bar), '公网：未勾选下单后提示未开启通知', bar.replace(/\n/g, ' | ').slice(0, 50));

  // 版本清单
  const ver = await page.evaluate(async () => (await fetch('/app-version.json')).json());
  ok(ver.apkCode === 47 && ver.versionName === '0.18.28', '公网：版本清单一致',
    'apkCode=' + ver.apkCode + ' ' + ver.versionName);

  ok(errs.length === 0, '公网：无 JS 报错', errs.join(' ; '));
  console.log(out.join('\n'));
  await browser.close();
  process.exit(out.every((l) => l.startsWith('✅')) ? 0 : 1);
})();
