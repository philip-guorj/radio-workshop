/**
 * 验证：未勾选的订单，在商店下载页也能「同意开通」更新通知
 *
 * 断言：
 *   1) 未勾选订单的下载页出现「同意开通更新通知」按钮
 *   2) 点击后提示已开通，按钮消失
 *   3) 服务端该订单 notifyOptIn 变 true
 *   4) 开通后 /api/app/bind 返回 200（App 可正常绑定）
 *   5) 已勾选订单不显示该按钮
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

  const newOrder = (optIn) => page.evaluate(async ([o, base]) => {
    const r = await fetch(base + '/api/checkout', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ packIds: ['free-experience'], notifyOptIn: o }),
    });
    return r.json();
  }, [optIn, BASE]);

  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  const noOpt = await newOrder(false);
  await page.click('#cart-open');
  await page.fill('#lookup-order', noOpt.orderId);
  await page.click('#lookup-btn');
  await page.waitForSelector('#upd-bar:not([hidden])', { timeout: 20000 });
  await page.waitForTimeout(900);

  const hasBtn = await page.locator('#upd-bar .optin-enable').count();
  ok(hasBtn === 1, '未勾选订单显示「同意开通」按钮');

  const btnTxt = hasBtn ? await page.locator('#upd-bar .optin-enable').innerText() : '';
  ok(/同意开通更新通知/.test(btnTxt), '按钮文案正确', btnTxt);

  // 点击开通
  await page.locator('#upd-bar .optin-enable').click();
  await page.waitForFunction(() => {
    const b = document.querySelector('#upd-bar .hint');
    return b && /已开通/.test(b.textContent);
  }, null, { timeout: 15000 });
  const doneTxt = await page.locator('#upd-bar .hint').innerText();
  ok(/已开通/.test(doneTxt), '点击后提示已开通', doneTxt);

  const stillThere = await page.locator('#upd-bar .optin-enable').count();
  ok(stillThere === 0, '开通后按钮消失');

  // 服务端状态
  const st = await page.evaluate(async ([id, base]) => {
    const r = await fetch(base + '/api/order/status?orderId=' + encodeURIComponent(id));
    return r.json();
  }, [noOpt.orderId, BASE]);
  ok(st.notifyOptIn === true, '服务端已记录 notifyOptIn=true');

  // App 可绑定
  const bindStatus = await page.evaluate(async ([id, base]) => {
    const r = await fetch(base + '/api/app/bind', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: id }),
    });
    return r.status;
  }, [noOpt.orderId, BASE]);
  ok(bindStatus === 200, '开通后 App 绑定返回 200', 'status=' + bindStatus);

  // 已勾选订单不显示按钮
  const yesOpt = await newOrder(true);
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.click('#cart-open');
  await page.fill('#lookup-order', yesOpt.orderId);
  await page.click('#lookup-btn');
  await page.waitForSelector('#upd-bar:not([hidden])', { timeout: 20000 });
  await page.waitForTimeout(800);
  const none = await page.locator('#upd-bar .optin-enable').count();
  ok(none === 0, '已勾选订单不显示开通按钮');

  // 英文文案
  await page.evaluate(() => {
    const b = document.querySelector('#lang-toggle button[data-lang="en"]'); if (b) b.click();
  });
  await page.waitForTimeout(500);

  ok(errs.length === 0, '无 JS 报错', errs.join(' ; '));
  console.log(out.join('\n'));
  await browser.close();
  process.exit(out.every((l) => l.startsWith('✅')) ? 0 : 1);
})();
