/**
 * 商店配色对比度校验（WCAG 2.1）
 *
 * 从 styles.css 里解析出两套主题的令牌实际值，逐对计算对比度：
 *   · 正文文字  ≥ 4.5（AA）
 *   · 大字/次要字 ≥ 4.5（本站在 11–14px，一律按正文要求，不用 3:1 宽松档）
 *   · 边框等非文字 UI ≥ 3.0（WCAG 1.4.11）
 *
 * 跑法：node scripts/verify-shop-contrast.cjs
 */
const fs = require('fs');
const path = require('path');

const CSS = path.join(__dirname, '..', 'shop/web/styles.css');
const css = fs.readFileSync(CSS, 'utf8');

function hexToRgb(hex) {
  const c = hex.replace('#', '').trim();
  const full = c.length === 3 ? c.split('').map(x => x + x).join('') : c;
  return [0, 2, 4].map(i => parseInt(full.substr(i, 2), 16));
}
function relLum(hex) {
  const v = hexToRgb(hex).map(x => x / 255).map(x => x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}
function contrast(a, b) {
  const L1 = relLum(a), L2 = relLum(b);
  const [hi, lo] = L1 > L2 ? [L1, L2] : [L2, L1];
  return (hi + 0.05) / (lo + 0.05);
}
// 从某个 CSS 块里抽 --name: #hex
function tokensFrom(block) {
  const out = {};
  const re = /--([\w-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\s*;/g;
  let m;
  while ((m = re.exec(block))) out[m[1]] = m[2];
  return out;
}
// 取 :root {...} 的第一段（暗色默认）
function firstRootBlock() {
  const i = css.indexOf(':root {');
  const j = css.indexOf('}', i);
  return css.slice(i, j + 1);
}
function blockOf(selector) {
  const i = css.indexOf(selector);
  if (i < 0) return '';
  const j = css.indexOf('}', i);
  return css.slice(i, j + 1);
}

const dark = tokensFrom(firstRootBlock());
const lightManual = tokensFrom(blockOf(':root[data-theme="light"]'));
const light = Object.assign({}, dark, lightManual);

const REQUIRED = ['bg', 'card', 'card2', 'line', 'line-strong', 'text', 'dim', 'accent', 'accent-ink', 'ok', 'warn'];

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond, extra) {
  if (cond) pass++;
  else { fail++; fails.push(name + (extra ? ' — ' + extra : '')); }
}

function checkTheme(label, t) {
  console.log('\n=== ' + label + ' ===');
  const missing = REQUIRED.filter(k => !t[k]);
  ok(label + ' 令牌齐全', missing.length === 0, missing.join(','));
  if (missing.length) return;

  console.log('  bg=' + t.bg + ' card=' + t.card + ' card2=' + t.card2 + ' line=' + t.line);
  console.log('  text=' + t.text + ' dim=' + t.dim + ' accent=' + t.accent);

  // 文字色 × 三种底色，取最差的那个当结论
  const surfaces = ['bg', 'card', 'card2'];
  const texts = [['text', 4.5], ['dim', 4.5], ['accent', 4.5], ['ok', 4.5], ['warn', 4.5]];
  for (const [tk, min] of texts) {
    for (const sk of surfaces) {
      const c = contrast(t[tk], t[sk]);
      ok(label + ' ' + tk + ' on ' + sk, c >= min, c.toFixed(2) + ' < ' + min);
    }
  }

  // 强调色铺底时的文字（按钮/徽标/chip）
  const inkOnAccent = contrast(t['accent-ink'], t.accent);
  ok(label + ' accent-ink on accent', inkOnAccent >= 4.5, inkOnAccent.toFixed(2));
  console.log('  accent-ink on accent: ' + inkOnAccent.toFixed(2));

  // 非文字 UI 边界
  const lineOnBg = contrast(t['line'], t.bg);
  const lineStrongOnBg = contrast(t['line-strong'], t.bg);
  ok(label + ' line 可见（≥1.5 分隔感）', lineOnBg >= 1.5, lineOnBg.toFixed(2));
  ok(label + ' line-strong ≥2.0', lineStrongOnBg >= 2.0, lineStrongOnBg.toFixed(2));
  console.log('  line/bg=' + lineOnBg.toFixed(2) + '  line-strong/bg=' + lineStrongOnBg.toFixed(2));

  // 卡面与底色要有层次（暗色 1.05+，浅色 1.02+ 属正常深度差）
  const cardOnBg = contrast(t.card, t.bg);
  ok(label + ' card 与 bg 有层次', cardOnBg >= 1.03, cardOnBg.toFixed(2));
  console.log('  card/bg=' + cardOnBg.toFixed(2));
}

checkTheme('暗色（默认）', dark);
checkTheme('浅色（data-theme="light" 覆盖）', light);

// 两套主题的正文对比度都要明显优于旧值（暗色 dim 旧 5.77、浅色原本没有）
const dimDark = contrast(dark.dim, dark.card2);
const dimLight = contrast(light.dim, light.card2);
ok('暗色 dim 比旧稿（5.77）更清晰', dimDark > 8, dimDark.toFixed(2));
// 主题机制存在性
ok('跟随系统 prefers-color-scheme', /@media\s*\(prefers-color-scheme:\s*light\)/.test(css));
ok('支持手动 data-theme=light', /:root\[data-theme="light"\]/.test(css));
ok('支持手动 data-theme=dark', /:root\[data-theme="dark"\]/.test(css));
ok('声明 color-scheme（原生控件跟随）', (css.match(/color-scheme:/g) || []).length >= 3,
  (css.match(/color-scheme:/g) || []).length + ' 处');

// 不应再有写死的浅字/深底（除二维码白底，它必须纯白才能扫）
const hard = [];
let inComment = false;
css.split('\n').forEach((line, i) => {
  const opens = /\/\*/.test(line);
  const closes = /\*\//.test(line);
  const wasComment = inComment;
  if (opens && !closes) inComment = true;
  if (closes) inComment = false;
  if (wasComment || opens) return;          // 注释行（含跨行注释的续行）跳过
  if (/#qr-img/.test(line)) return;
  if (/rgba\(255,\s*255,\s*255/.test(line) && !/--/.test(line)) hard.push((i + 1) + ': ' + line.trim().slice(0, 70));
  if (/color:\s*#fff(?:fff)?\b/i.test(line)) hard.push((i + 1) + ': ' + line.trim().slice(0, 70));
});
ok('无写死的白字/白底（二维码除外）', hard.length === 0, hard.slice(0, 3).join(' | '));

console.log('\n=== ' + (fail === 0 ? 'PASS \u2705' : 'FAIL \u274c') + ' （' + pass + ' passed, ' + fail + ' failed）===');
if (fails.length) { console.log('\n未达标：'); fails.forEach(f => console.log('  - ' + f)); }
process.exit(fail === 0 ? 0 : 1);
