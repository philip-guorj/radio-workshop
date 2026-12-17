/**
 * 公网验证：商店页「发送到 App」按钮 + App 版本清单一致性
 */
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');
const BASE = 'https://radioworkshop.ccbreeze.cloud';
const ORDER = 'RWMXD10KHR-EC53';

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  });
  const page = await (await browser.newContext()).newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));

  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.click('#cart-open');
  await page.waitForSelector('#lookup-order', { state: 'visible' });
  await page.fill('#lookup-order', ORDER);
  await page.click('#lookup-btn');
  await page.waitForSelector('#upd-bar:not([hidden])', { timeout: 15000 });
  await page.waitForTimeout(1200);

  const btns = await page.locator('#upd-bar button').allInnerTexts();
  const hasSend = btns.some((t) => /发送到 App|Send to App/.test(t));
  console.log((hasSend ? '✅' : '❌') + ' 商店页有「发送到 App」按钮: ' + JSON.stringify(btns));

  // 点击后应提示文案（深链在桌面无 App，靠复制订单号兜底）
  const sendBtn = page.locator('#upd-bar button', { hasText: /发送到 App|Send to App/ });
  if (await sendBtn.count()) {
    await sendBtn.first().click();
    await page.waitForTimeout(600);
    const hint = await page.locator('#upd-bar .hint').innerText();
    console.log((/已复制订单号|copied/.test(hint) ? '✅' : '❌') + ' 点击后给出兜底提示: ' + hint.slice(0, 50));
  }

  // 版本清单
  const ver = await page.evaluate(async () => {
    const r = await fetch('/app-version.json');
    return r.json();
  });
  const okVer = ver.apkCode === 46 && ver.versionName === '0.18.27';
  console.log((okVer ? '✅' : '❌') + ' app-version.json 一致: apkCode=' + ver.apkCode + ' name=' + ver.versionName);

  console.log(errs.length ? '❌ JS 报错: ' + errs.join(' ; ') : '✅ 无 JS 报错');
  await browser.close();
  process.exit(hasSend && okVer && !errs.length ? 0 : 1);
})();
