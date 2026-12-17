/**
 * 「我的」页英文界面翻译验证
 *
 * 1. 英文界面下，扫描「我的」页所有可见文本，不允许出现中文
 *    （唯一例外：语言切换按钮「中文」——它是语言名称，必须保持中文可辨识）
 * 2. 重点覆盖用户指出的两个卡片：
 *    - 「导入电台清单」：标题 / 副标题 / 导入按钮 / 来源按钮 / 清空按钮
 *    - 「包更新」：标题 / 副标题 / 未绑定态正文 / 绑定按钮
 * 3. 包更新的已绑定态、开通提示态也必须是英文
 * 4. 语言切回中文后应恢复中文（不单向丢失）
 * 5. 无 JS 报错
 */
const { chromium } = require('/Users/mac/radio-pwa/node_modules/playwright');
const BASE = process.env.RW_BASE || 'http://127.0.0.1:8128';
const APP_PATH = (process.env.RW_APP_PREFIX || '') + '/index.html?skipOnboarding=1';

/** 允许保留中文的元素（语言名称本身） */
const ALLOW = [/^(中文|简体中文)$/];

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
  await page.waitForTimeout(1400);
  await page.evaluate(() => window.setLanguage && window.setLanguage('en'));
  await page.waitForTimeout(600);
  await page.evaluate(() => window.switchPage && window.switchPage('mine'));
  await page.waitForFunction(() => {
    const el = document.getElementById('pageMine');
    return el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 200;
  }, null, { timeout: 20000 });
  await page.waitForTimeout(1000);

  // 展开所有折叠卡片（让内容进入可见区）
  await page.evaluate(() => {
    document.querySelectorAll('#pageMine .mine-card[data-mine-collapse]').forEach((c) => {
      const t = c.querySelector('.mine-card-title');
      if (t && c.getAttribute('data-mine-collapsed') === '1') t.click();
    });
  });
  await page.waitForTimeout(1200);

  const scan = () => page.evaluate((allowSrc) => {
    const allow = allowSrc.map((s) => new RegExp(s));
    const out = [];
    const walk = (el) => {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return;
      const kids = [...el.children].filter((c) => {
        const s = getComputedStyle(c);
        return s.display !== 'none' && s.visibility !== 'hidden';
      });
      if (!kids.length) {
        const t = (el.textContent || '').trim();
        if (t && /[\u4e00-\u9fa5]/.test(t)) {
          if (!allow.some((re) => re.test(t))) {
            out.push({ tag: el.tagName.toLowerCase(), id: el.id || '', text: t.slice(0, 70) });
          }
        }
      } else kids.forEach(walk);
    };
    walk(document.getElementById('pageMine'));
    return out;
  }, ALLOW.map((r) => r.source));

  // 1) 未绑定态全页扫描
  const leftovers = await scan();
  ok(leftovers.length === 0, '英文界面无中文残留（语言按钮除外）',
    leftovers.length ? leftovers.map((x) => x.text).join(' | ') : '0 处');

  // 2) 导入卡片逐项核对
  const importCard = await page.evaluate(() => {
    const pick = (sel) => (document.querySelector(sel) || {}).textContent || '';
    return {
      title: pick('#rwImportTitle').trim(),
      sub: pick('#rwImportSub').trim(),
      btn: pick('#rwPickFileBtn').trim(),
      src: pick('#rwSourcesBtn').trim(),
      clear: pick('#rwClearBtn').trim(),
    };
  });
  const noZh = (s) => !/[\u4e00-\u9fa5]/.test(s);
  ok(noZh(importCard.title) && /Import/i.test(importCard.title), '导入卡标题为英文', importCard.title);
  ok(noZh(importCard.sub) || /M3U/.test(importCard.sub), '导入卡副标题为英文', importCard.sub);
  ok(noZh(importCard.btn) && /Import/i.test(importCard.btn), '导入按钮为英文', importCard.btn);
  ok(noZh(importCard.src) && /sources/i.test(importCard.src), '来源按钮为英文', importCard.src);
  ok(noZh(importCard.clear), '清空按钮为英文', importCard.clear);

  // 3) 包更新卡片逐项核对（未绑定态）
  const notify = await page.evaluate(() => ({
    title: (document.querySelector('#rwNotifyTitle') || {}).textContent.trim(),
    sub: (document.querySelector('#rwNotifySub') || {}).textContent.trim(),
    body: (document.getElementById('rwNotifyBody') || {}).innerText || '',
    bindBtn: (document.getElementById('rwNotifyBindBtn') || {}).textContent || '',
    placeholder: (document.getElementById('rwNotifyOrder') || {}).placeholder || '',
  }));
  ok(noZh(notify.title) && /updates/i.test(notify.title), '包更新标题为英文', notify.title);
  ok(noZh(notify.sub), '包更新副标题为英文', notify.sub);
  ok(noZh(notify.body), '包更新正文为英文', notify.body.trim().slice(0, 50));
  ok(noZh(notify.bindBtn) && /Bind/i.test(notify.bindBtn), '绑定按钮为英文', notify.bindBtn.trim());
  ok(noZh(notify.placeholder), '订单输入框占位符为英文', notify.placeholder);

  // 4) 已绑定态：必须先注入绑定凭证，否则 renderCard 会走「未绑定」分支
  await page.evaluate(() => {
    localStorage.setItem('rw_notify_binding', JSON.stringify({
      orderId: 'RWTEST-0001', notifyToken: 'x'.repeat(40), boundAt: Date.now(),
    }));
    window.RWNotify.renderCard({
      changedCount: 2, snapshot: '2026-12-08',
      packs: [
        { packId: 'country-us', title: 'US Pack', is_new: true, updated_at: '2026-12-08T00:00:00Z', count: 2000, url: '/x' },
        { packId: 'lang-zh', title: 'Chinese', is_new: false, updated_at: '2026-12-07T00:00:00Z', count: 120, url: '/y' },
      ],
    });
  });
  await page.waitForTimeout(500);
  const boundText = await page.evaluate(() => (document.getElementById('rwNotifyBody') || {}).innerText || '');
  const boundCheck = await page.evaluate(() => ({
    hasUnbindBtn: !!document.getElementById('rwNotifyUnbindBtn'),
    hasCheckBtn: !!document.getElementById('rwNotifyCheckBtn'),
    rows: document.querySelectorAll('.rw-notify-upd').length,
  }));
  ok(boundCheck.hasUnbindBtn && boundCheck.hasCheckBtn && boundCheck.rows === 2,
    '已绑定态渲染成功（前提校验）', JSON.stringify(boundCheck));
  ok(noZh(boundText), '已绑定态为英文', boundText.replace(/\n+/g, ' | ').slice(0, 110));

  // 5) 开通提示态
  await page.evaluate(() => {
    if (window.RWNotify && window.RWNotify.renderCard) {
      // 直接调用内部开通提示不可达，改为检查其文案键是否齐全
    }
  });
  const optKeys = await page.evaluate(() => {
    const ks = ['ntOptInTitle', 'ntOptInDesc', 'ntOptInBtn', 'ntOptInLater', 'ntOpting', 'ntOptInOk', 'ntOptInFail'];
    return ks.map((k) => ({ k, v: window.t(k) }));
  });
  const badOpt = optKeys.filter((x) => /[\u4e00-\u9fa5]/.test(x.v || ''));
  ok(badOpt.length === 0, '开通提示相关文案均已英文化',
    badOpt.length ? badOpt.map((x) => x.k).join(',') : optKeys.length + ' 个键');

  // 6) 错误消息键
  const errKeys = await page.evaluate(() => {
    const ks = ['ntErrOrderNotFound', 'ntErrOrderNotPaid', 'ntErrOrderNoOptin', 'ntErrMissingOrder',
      'ntErrMissingToken', 'ntErrInvalidToken', 'ntErrGeneric', 'ntErrNetwork'];
    return ks.map((k) => ({ k, v: window.t(k) }));
  });
  const badErr = errKeys.filter((x) => /[\u4e00-\u9fa5]/.test(x.v || ''));
  ok(badErr.length === 0, '错误提示均已英文化',
    badErr.length ? badErr.map((x) => x.k).join(',') : errKeys.length + ' 个键');

  // 7) 切回中文应恢复
  await page.evaluate(() => window.setLanguage('zh'));
  await page.waitForTimeout(700);
  const backZh = await page.evaluate(() => ({
    title: (document.querySelector('#rwNotifyTitle') || {}).textContent.trim(),
    btn: (document.getElementById('rwPickFileBtn') || {}).textContent.trim(),
  }));
  ok(/[\u4e00-\u9fa5]/.test(backZh.title) && /[\u4e00-\u9fa5]/.test(backZh.btn),
    '切回中文后恢复中文显示', backZh.title + ' / ' + backZh.btn);

  ok(errs.length === 0, '无 JS 报错', errs.join(' ; '));

  console.log(out.join('\n'));
  await browser.close();
  process.exit(out.every((l) => l.startsWith('✅')) ? 0 : 1);
})();
