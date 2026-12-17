// sources-panel-smoke.cjs
// 「电台来源」面板回归测试：一次点击即开、再次点击关闭、不重复叠层；
// 被更高层遮挡时必须走内联兜底而不是静默无反应。
//
// 背景（2026-12-07 修的真实 bug）：
//   .help-overlay z-index=20000 低于启动引导层 #rwOnboarding(100000) → 面板建在下面被完全遮挡；
//   而 rwOpenSourcesSmart 的可见性检测只看 display/尺寸（都正常）→ 误判"已可见"→ 不走兜底
//   → 首次点击看似无反应；第二次点击才因"已开→关"分支清掉面板、300ms 后走内联兜底显现。
//   用户观感即"要点两次"。
//
// 运行：node scripts/sources-panel-smoke.cjs   （需 dev server 监听 127.0.0.1:8124）
'use strict';
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');
const APP = 'http://127.0.0.1:8124/index.html?skipOnboarding=0';

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok });
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail ? ' — ' + detail : ''));
}

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });
  const page = await (await browser.newContext()).newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));

  await page.goto(APP, { waitUntil: 'commit', timeout: 20000 });
  await page.waitForFunction(() => {
    const m = document.querySelector('main');
    return m && m.innerHTML.length > 500;
  }, { timeout: 30000 });

  // 引导层需可见（该按钮在 #rwOnboarding 内）
  const onboardVisible = await page.evaluate(() => {
    const o = document.getElementById('rwOnboarding');
    return o ? getComputedStyle(o).display !== 'none' : false;
  });
  check('引导层可见（测试前提）', onboardVisible);

  // 面板状态探针：用命中测试判断"真的可见"，而不是只看 DOM 存在
  const probe = () => page.evaluate(() => {
    const help = document.querySelector('.help-panel[data-src-panel="1"]');
    const inline = document.querySelector('[data-rw-src-inline="1"]');
    const panelEl = help || (inline ? inline.firstElementChild : null);
    let visible = false;
    if (panelEl) {
      const r = panelEl.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      visible = !!(hit && (hit === panelEl || panelEl.contains(hit)));
    }
    return {
      settingsPanel: !!help,
      inlinePanel: !!inline,
      visible,
      total: (help ? 1 : 0) + (inline ? 1 : 0)
    };
  });

  const clickSources = () => page.evaluate(() => {
    const b = Array.from(document.querySelectorAll('#rwOnboarding button'))
      .find(x => (x.innerText || '').includes('电台来源'));
    if (b) b.click();
  });

  // ① 一次点击即打开（核心回归点）
  await clickSources();
  await page.waitForTimeout(700);
  const s1 = await probe();
  check('① 一次点击即打开且真正可见', s1.visible === true && s1.total === 1,
    `settingsPanel=${s1.settingsPanel} inline=${s1.inlinePanel} visible=${s1.visible}`);

  // ② 再点一次 → 关闭（不得"关掉又重建"）
  await clickSources();
  await page.waitForTimeout(700);
  const s2 = await probe();
  check('② 二次点击关闭，无残留', s2.total === 0, 'total=' + s2.total);

  // ③ 第三次 → 重新打开，且只有 1 个面板
  await clickSources();
  await page.waitForTimeout(700);
  const s3 = await probe();
  check('③ 重新打开且无重复叠层', s3.visible === true && s3.total === 1, 'total=' + s3.total);

  // ④ 面板内有「选择文件」导入行
  const hasImport = await page.evaluate(() => {
    const host = document.querySelector('.help-panel[data-src-panel="1"]') || document.querySelector('[data-rw-src-inline="1"]');
    if (!host) return false;
    return Array.from(host.querySelectorAll('div')).some(d => (d.innerText || '').includes('选择文件'));
  });
  check('④ 面板含「选择文件」导入行', hasImport);

  // 关掉当前面板，进入遮挡场景
  await clickSources();
  await page.waitForTimeout(600);

  // ⑤ 人为加更高层遮挡 → 必须走内联兜底（而非静默无反应）
  await page.evaluate(() => {
    const blocker = document.createElement('div');
    blocker.id = 'rwTestBlocker';
    // 真实遮挡必须能被 elementFromPoint 命中（pointer-events 默认 auto）
    blocker.style.cssText = 'position:fixed;inset:0;z-index:9999999;background:rgba(0,0,0,.01);';
    document.body.appendChild(blocker);
  });
  await clickSources();
  await page.waitForTimeout(900);
  const bumpedToInline = await page.evaluate(() => !!document.querySelector('[data-rw-src-inline="1"]'));
  check('⑤ 被遮挡时走内联兜底', bumpedToInline === true);

  // 移除遮挡后应真正可见
  await page.evaluate(() => { const b = document.getElementById('rwTestBlocker'); if (b) b.remove(); });
  await page.waitForTimeout(150);
  const s5 = await probe();
  check('⑤ 兜底面板可见且不叠层', s5.visible === true && s5.total === 1,
    `visible=${s5.visible} total=${s5.total}`);

  // ⑥ 兜底面板可被再次点击关闭
  await clickSources();
  await page.waitForTimeout(700);
  const s6 = await probe();
  check('⑥ 兜底面板可关闭', s6.total === 0, 'total=' + s6.total);

  // ⑦ 全程无 JS 错误
  check('⑦ 零 pageerror', errors.length === 0, errors.join(' | ').slice(0, 300));

  await browser.close();
  const pass = checks.filter(c => c.ok).length;
  console.log(`\n${pass}/${checks.length} checks PASS`);
  process.exit(pass === checks.length ? 0 : 1);
})().catch(e => {
  console.error('FATAL:', e);
  process.exit(1);
});
