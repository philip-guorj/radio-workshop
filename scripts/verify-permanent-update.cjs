/**
 * 验证「一次购买，永久免费更新」前端链路（Playwright）
 *
 * 前置：本地 shop 服务已在 8099 运行，且 orders.json 含 RWTEST-0001(paid)
 * 断言：
 *   1) 凭订单号查询 → 下载区出现 #upd-bar，含承诺文案与「获取最新版本」按钮
 *   2) 每包行出现 .dl-upd「更新于 … · N 台」
 *   3) 点击「获取最新版本」→ 状态提示变为「已是最新版本」
 *   4) 切换英文后文案仍正确
 */
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');

const BASE = process.env.RW_BASE || 'http://127.0.0.1:8099';
const ORDER = process.env.RW_ORDER || 'RWTEST-0001';

(async () => {
  const browser = await chromium.launch({
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  });
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto(BASE + '/', { waitUntil: 'networkidle' });

  // 凭订单号查询（控件在购物车抽屉内，需先打开）
  await page.click('#cart-open');
  await page.waitForSelector('#lookup-order', { state: 'visible', timeout: 5000 });
  await page.fill('#lookup-order', ORDER);
  await page.click('#lookup-btn');
  await page.waitForSelector('#upd-bar:not([hidden])', { timeout: 10000 });

  const barText = await page.locator('#upd-bar').innerText();
  const ok2 = /永久免费更新/.test(barText) && /获取最新版本/.test(barText);
  console.log((ok2 ? '✅' : '❌') + ' 下载区更新条: ' + barText.replace(/\n/g, ' | ').slice(0, 60));

  await page.waitForSelector('#dl-list .dl-row .dl-upd', { timeout: 8000 });
  const updLine = await page.locator('#dl-list .dl-row .dl-upd').first().innerText();
  const ok3 = /更新于 \d{4}-\d{2}-\d{2}/.test(updLine) && /台/.test(updLine);
  console.log((ok3 ? '✅' : '❌') + ' 每包版本行: ' + updLine);

  // 点击获取最新版本
  await page.locator('#upd-bar .btn').first().click();
  await page.waitForFunction(() => /已是最新版本/.test(document.querySelector('#upd-bar .hint').textContent), null, { timeout: 8000 });
  const doneText = await page.locator('#upd-bar .hint').innerText();
  console.log('✅ 点击获取最新: ' + doneText);

  // 下载链接可点（HEAD 校验服务端 200）
  const href = await page.locator('#dl-list .dl-row a').first().getAttribute('href');
  const absUrl = href.startsWith('http') ? href : BASE + href;
  const resp = await page.request.head(absUrl);
  console.log((resp.status() === 200 ? '✅' : '❌') + ' 下载链接可访问: ' + absUrl + ' → ' + resp.status());

  // 英文切换后文案仍正确
  await page.click('#lang-toggle button[data-lang="en"]');
  const enText = await page.locator('#upd-bar').innerText();
  const ok5 = /Buy once, updated forever/.test(enText);
  console.log((ok5 ? '✅' : '❌') + ' 切换英文后文案: ' + enText.replace(/\n/g, ' | ').slice(0, 60));

  console.log(errors.length ? '❌ 页面报错: ' + errors.join(' ; ') : '✅ 无 JS 报错');
  await browser.close();
  process.exit(ok2 && ok3 && ok5 && !errors.length ? 0 : 1);
})();
