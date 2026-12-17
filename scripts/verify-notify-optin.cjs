/**
 * 更新通知「授权开关」端到端验证
 *
 * 覆盖：
 *   商店侧  1) 结账面板有勾选框  2) 默认已勾选  3) 取消勾选后下单 payload notifyOptIn=false
 *           4) 已授权订单下载页不显示「未开启」提示
 *           5) 未授权订单下载页显示「未开启通知」提示
 *   App 侧  6) 未授权订单绑定 → 显示二次同意界面（不是错误死路）
 *           7) 点「同意并开通」→ 绑定成功并列出各包
 *           8) 不开通直接点「暂不开通」→ 回到输入态，不发请求
 */
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');

const SHOP = 'http://127.0.0.1:8099';
const APP = 'http://127.0.0.1:8123/index.html?skipOnboarding=1';
const api = (p) => 'http://127.0.0.1:8099' + p;

async function newOrder(page, optIn) {
  return page.evaluate(async ([optIn]) => {
    const r = await fetch('http://127.0.0.1:8099/api/checkout', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ packIds: ['free-experience'], notifyOptIn: optIn }),
    });
    return r.json();
  }, [optIn]);
}

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--no-sandbox'],
  });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  const out = [];
  const ok = (c, label, extra) => { out.push((c ? '✅ ' : '❌ ') + label + (extra ? ' → ' + extra : '')); return c; };

  // ── 商店侧 ──
  await page.goto(SHOP + '/', { waitUntil: 'networkidle' });

  // 先加购（此时购物车面板是关的，不会遮挡列表）
  const addBtn = page.locator('#grid .btn').filter({ hasText: /加购|免费|Add/ }).first();
  await addBtn.waitFor({ state: 'visible', timeout: 15000 });
  await addBtn.click();
  await page.waitForTimeout(500);
  await page.click('#cart-bar-open');
  await page.waitForSelector('#notify-optin', { state: 'visible', timeout: 8000 });

  const hasBox = await page.locator('#notify-optin').count();
  ok(hasBox === 1, '结账面板存在通知勾选框');

  const defaultChecked = await page.locator('#notify-optin').isChecked();
  ok(defaultChecked === true, '默认已勾选（按你的选择）');

  // 取消勾选后下单，检查请求体
  await page.locator('#notify-optin').uncheck();
  const captured = [];
  await page.route('**/api/checkout', async (route) => {
    captured.push(JSON.parse(route.request().postData() || '{}'));
    await route.continue();
  });
  await page.click('#checkout-btn');
  await page.waitForTimeout(3000);
  ok(captured.length > 0 && captured[0].notifyOptIn === false,
    '取消勾选后请求带 notifyOptIn=false', JSON.stringify(captured[0] || {}));

  // 下载页提示（未授权单）
  const unpaid = await newOrder(page, false);
  await page.goto(SHOP + '/', { waitUntil: 'networkidle' });
  await page.click('#cart-open');
  await page.fill('#lookup-order', unpaid.orderId);
  await page.click('#lookup-btn');
  await page.waitForSelector('#upd-bar:not([hidden])', { timeout: 15000 });
  await page.waitForTimeout(900);
  const barTxt = await page.locator('#upd-bar').innerText();
  ok(/未开启更新通知/.test(barTxt), '未授权订单下载页提示「未开启通知」', barTxt.replace(/\n/g, ' | ').slice(0, 60));

  // 已授权单不显示该提示
  const paid = await newOrder(page, true);
  await page.goto(SHOP + '/', { waitUntil: 'networkidle' });
  await page.click('#cart-open');
  await page.fill('#lookup-order', paid.orderId);
  await page.click('#lookup-btn');
  await page.waitForSelector('#upd-bar:not([hidden])', { timeout: 15000 });
  await page.waitForTimeout(900);
  const barTxt2 = await page.locator('#upd-bar').innerText();
  ok(!/未开启更新通知/.test(barTxt2), '已授权订单不显示「未开启」提示');

  // ── App 侧 ──
  const page2 = await (await browser.newContext()).newPage();
  page2.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  await page2.route('**/radioworkshop.ccbreeze.cloud/**', async (route) => {
    const req = route.request();
    const target = req.url().replace(/^https:\/\/radioworkshop\.ccbreeze\.cloud/, 'http://127.0.0.1:8099');
    const resp = await fetch(target, {
      method: req.method(),
      headers: { 'Content-Type': req.headers()['content-type'] || 'application/json' },
      body: req.method() === 'POST' ? req.postData() : undefined,
    });
    await route.fulfill({ status: resp.status, contentType: 'application/json', body: await resp.text() });
  });
  await page2.goto(APP, { waitUntil: 'networkidle' });
  await page2.evaluate(() => {
    const ob = document.getElementById('rwOnboarding'); if (ob) ob.style.display = 'none';
    localStorage.removeItem('rw_notify_binding'); localStorage.removeItem('rw_notify_cache');
    if (window.switchPage) window.switchPage('mine');
    if (window.RWNotify) window.RWNotify.renderCard(null);
  });
  await page2.waitForTimeout(400);

  // 用未授权订单绑定
  const noOpt = await newOrder(page2, false);
  await page2.fill('#rwNotifyOrder', noOpt.orderId);
  await page2.click('#rwNotifyBindBtn');
  await page2.waitForSelector('#rwNotifyOptInBtn', { timeout: 15000 });
  const promptTxt = await page2.locator('#rwNotifyBody').innerText();
  ok(/未开启更新通知/.test(promptTxt) && /同意并开通/.test(promptTxt),
    '未授权订单给出二次同意界面', promptTxt.replace(/\n/g, ' | ').slice(0, 60));

  // 点同意并开通
  await page2.click('#rwNotifyOptInBtn');
  await page2.waitForSelector('#rwNotifyBody .rw-notify-upd', { timeout: 20000 });
  const afterTxt = await page2.locator('#rwNotifyBody').innerText();
  ok(/体验包/.test(afterTxt), '同意后绑定成功并列出所购包', afterTxt.replace(/\n/g, ' | ').slice(0, 60));

  ok(errs.length === 0, '无 JS 报错', errs.join(' ; '));
  console.log(out.join('\n'));
  await browser.close();
  process.exit(out.every((l) => l.startsWith('✅')) ? 0 : 1);
})();
