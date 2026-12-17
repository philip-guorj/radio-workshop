/**
 * 「使用指南」弹窗分节归属验证
 *
 * 1. 「如何停止播放？」「音量稳定在哪里开关？」不再出现在「关于与支持」分节
 * 2. 二者已归入「播放与控制」分节
 * 3. 「关于与支持」分节剩余 4 条，且都是该主题内容
 * 4. 全部分节条数、总条数守恒（没有条目丢失）
 * 5. 英文视图同样正确
 * 6. 无 JS 报错
 */
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');
const BASE = process.env.RW_BASE || 'http://127.0.0.1:8127';
const APP_PATH = (process.env.RW_APP_PREFIX || '') + '/index.html?skipOnboarding=1';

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
  await page.waitForFunction(() => typeof window.showHelpGuide === 'function', null, { timeout: 20000 });
  await page.evaluate(() => window.showHelpGuide());
  await page.waitForTimeout(600);

  const read = () => page.evaluate(() => {
    const c = document.querySelector('#helpGuideOverlay div[style*="font-size:14px"]')
           || document.querySelector('#helpGuideOverlay div div');
    const secs = [];
    let cur = null;
    [...c.children].forEach((e) => {
      if (e.tagName === 'H3') { cur = { title: e.textContent.trim(), items: [] }; secs.push(cur); }
      else if (e.tagName === 'P' && cur) {
        const t = e.textContent.trim();
        // 末尾的「更新日期」是页脚，不属于任何分节问答
        if (!/^(更新日期|更新内容|Updated|Content updated)/.test(t)) cur.items.push(t);
      }
    });
    return secs;
  });

  const zh = await read();
  const find = (kw) => zh.find((s) => s.title.includes(kw));
  const sec2 = find('播放与控制');
  const sec7 = find('关于与支持');

  const inSec7 = (kw) => sec7.items.some((t) => t.includes(kw));
  const inSec2 = (kw) => sec2.items.some((t) => t.includes(kw));

  ok(!inSec7('如何停止播放'), '「如何停止播放」已移出「关于与支持」');
  ok(!inSec7('音量稳定'), '「音量稳定在哪里开关」已移出「关于与支持」');
  ok(inSec2('如何停止播放'), '「如何停止播放」已并入「播放与控制」');
  ok(inSec2('音量稳定'), '「音量稳定在哪里开关」已并入「播放与控制」');

  ok(sec7.items.length === 4, '「关于与支持」剩余 4 条', sec7.items.length + ' 条：' +
    sec7.items.map((t) => t.split('？')[0]).join(' / '));
  ok(sec2.items.length === 9, '「播放与控制」现有 9 条', sec2.items.length + ' 条');

  // 条目守恒：原 30 条问答
  const total = zh.reduce((n, s) => n + s.items.length, 0);
  ok(total === 30, '问答总数守恒（30 条，无丢失）', total + ' 条');

  // 两条恰好位于 sec2 末尾，顺序为 28 → 30
  const tail = sec2.items.slice(-2);
  ok(/如何停止播放/.test(tail[0]) && /音量稳定/.test(tail[1]),
    '二者顺序为「停止播放」→「音量稳定」', tail.map((t) => t.split('？')[0]).join(' → '));

  // 各分节标题齐全
  ok(zh.length === 7, '仍是 7 个分节', zh.map((s) => s.title.replace(/^[一二三四五六七]、/, '')).join('|'));

  // 英文视图
  const en = await page.evaluate(() => {
    const box = document.querySelector('#helpGuideOverlay');
    if (box) box.remove();
    if (window.setLanguage) window.setLanguage('en');
    window.showHelpGuide();
    const c = document.querySelector('#helpGuideOverlay div[style*="font-size:14px"]')
           || document.querySelector('#helpGuideOverlay div div');
    const secs = [];
    let cur = null;
    [...c.children].forEach((e) => {
      if (e.tagName === 'H3') { cur = { title: e.textContent.trim(), items: [] }; secs.push(cur); }
      else if (e.tagName === 'P' && cur) {
        const t = e.textContent.trim();
        // 末尾的「更新日期」是页脚，不属于任何分节问答
        if (!/^(更新日期|更新内容|Updated|Content updated)/.test(t)) cur.items.push(t);
      }
    });
    return secs;
  });
  const enSec2 = en.find((s) => /Playback & Control/.test(s.title));
  const enSec7 = en.find((s) => /About & Support/.test(s.title));
  ok(enSec2.items.some((t) => /stop playback/i.test(t)), '英文：停止播放已归入播放分节');
  ok(!enSec7.items.some((t) => /stop playback/i.test(t) || /Stable volume/i.test(t)),
    '英文：「关于与支持」不再含这两条');
  ok(enSec7.items.length === 4, '英文：「关于与支持」4 条', enSec7.items.length + ' 条');

  ok(errs.length === 0, '无 JS 报错', errs.join(' ; '));

  console.log(out.join('\n'));
  console.log('\n分节结构（中文）：');
  zh.forEach((s) => console.log('  ' + s.title + '（' + s.items.length + '）'));
  await browser.close();
  process.exit(out.every((l) => l.startsWith('✅')) ? 0 : 1);
})();
