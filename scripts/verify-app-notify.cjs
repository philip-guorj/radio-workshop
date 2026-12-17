/**
 * 「站 → App 更新消息」端到端验证（Playwright + 系统 Chrome）
 *
 * 前置：
 *   - 本地 shop 服务在 127.0.0.1:8099（含 RWTEST-0001 paid 订单、country-us 包）
 *   - www 静态服务在 127.0.0.1:8123
 * 做法：把 App 内硬编码的生产域名请求拦截并转发到本地 8099，其余逻辑不做任何改动。
 *
 * 断言：
 *   1) 未绑定时「我的」页显示订单号输入框
 *   2) 输入订单号绑定 → 显示各包版本行与「更新」按钮
 *   3) 首页顶部横幅出现（有新版本）
 *   4) 点「更新」→ 写入成功、横幅收起、包状态变为最新
 *   5) 深链 handleDeepLink 可解析并绑定
 */
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');
const http = require('http');

const APP = 'http://127.0.0.1:8123/index.html?skipOnboarding=1';
const LOCAL = 'http://127.0.0.1:8099';

function proxy(url) {
  // https://radioworkshop.ccbreeze.cloud/xxx?y → http://127.0.0.1:8099/xxx?y
  return url.replace(/^https:\/\/radioworkshop\.ccbreeze\.cloud/, LOCAL);
}

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--no-sandbox'],
  });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));

  // 拦截生产域名 → 本地服务（POST/GET 都转发，保留 body 与头）
  await page.route('**/radioworkshop.ccbreeze.cloud/**', async (route) => {
    const req = route.request();
    const target = proxy(req.url());
    try {
      const resp = await fetch(target, {
        method: req.method(),
        headers: { 'Content-Type': req.headers()['content-type'] || 'application/json' },
        body: req.method() === 'POST' ? req.postData() : undefined,
      });
      const body = await resp.text();
      await route.fulfill({
        status: resp.status,
        contentType: resp.headers.get('content-type') || 'application/json',
        body,
      });
    } catch (e) {
      await route.fulfill({ status: 502, body: 'proxy error: ' + e.message });
    }
  });

  const out = [];
  const ok = (cond, label, extra) => { out.push((cond ? '✅ ' : '❌ ') + label + (extra ? ' → ' + extra : '')); return cond; };

  await page.goto(APP, { waitUntil: 'networkidle' });
  // 首次启动空库会弹引导层，遮住「我的」页；测试里直接关掉（不影响被测逻辑）
  await page.evaluate(() => {
    var ob = document.getElementById('rwOnboarding');
    if (ob) { ob.style.display = 'none'; ob.classList.remove('rw-onboard'); }
  });

  // 1) 未绑定态（先切到「我的」页，卡片才可见）
  await page.evaluate(() => { try { localStorage.removeItem('rw_notify_binding'); localStorage.removeItem('rw_notify_cache'); } catch (e) {} });
  await page.evaluate(() => { try { if (window.switchPage) window.switchPage('mine'); } catch (e) {} });
  await page.evaluate(() => window.RWNotify && window.RWNotify.renderCard(null));
  await page.waitForTimeout(400);
  const hasInput = await page.locator('#rwNotifyOrder').count();
  ok(hasInput === 1, '未绑定时显示订单号输入框');

  // 2) 绑定
  await page.fill('#rwNotifyOrder', 'RWTEST-0001');
  await page.click('#rwNotifyBindBtn');
  await page.waitForSelector('#rwNotifyBody .rw-notify-upd', { timeout: 15000 });
  const rowText = await page.locator('#rwNotifyBody').innerText();
  ok(/美国电台包/.test(rowText), '绑定后列出所购包', rowText.replace(/\n/g, ' | ').slice(0, 70));
  const newBadge = await page.locator('#rwNotifyBody').innerText();
  ok(/NEW/.test(newBadge), '首次绑定标记 NEW');

  // 3) 首页横幅
  const bannerVisible = await page.locator('#rwUpdateBanner:not([hidden])').count();
  ok(bannerVisible === 1, '首页横幅显示有新版本', await page.locator('#rwUpdateBanner').innerText());

  // 4) 一键更新
  await page.locator('#rwNotifyBody .rw-notify-upd').first().click();
  await page.waitForFunction(() => {
    var m = document.getElementById('rwNotifyMsg');
    return m && /已更新|失败/.test(m.textContent);
  }, null, { timeout: 60000 });
  const msg = await page.locator('#rwNotifyMsg').innerText();
  ok(/已更新/.test(msg), '一键更新写入本地库', msg);

  // 更新后 ack → 横幅应收起
  await page.waitForTimeout(1500);
  const bannerAfter = await page.locator('#rwUpdateBanner[hidden]').count();
  ok(bannerAfter === 1, '确认更新后横幅收起');

  // 5) 深链解析
  const dl = await page.evaluate(() => {
    try { return window.RWNotify.handleDeepLink('radioworkshop://bind?order=RWTEST-0001'); }
    catch (e) { return 'err:' + e.message; }
  });
  ok(dl === true, '深链可解析订单号', String(dl));

  // 6) 错误路径：不存在的订单
  const bad = await page.evaluate(async () => {
    try { await window.RWNotify.bind('RW-NOT-EXIST'); return 'no-error'; }
    catch (e) { return e.message; }
  });
  ok(/没有查到/.test(bad), '错误订单给出明确提示', bad);

  console.log(out.join('\n'));
  console.log(errors.length ? '❌ JS 报错: ' + errors.join(' ; ') : '✅ 无 JS 报错');
  await browser.close();
  process.exit(out.every((l) => l.startsWith('✅')) && !errors.length ? 0 : 1);
})();
