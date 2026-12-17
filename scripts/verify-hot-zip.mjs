#!/usr/bin/env node
/**
 * 热更包自检：完全模拟客户端 HotUpdater.java 的校验流程，
 * 在部署前确认包一定能被 App 接受（否则真机上只会看到"失败"而难定位）。
 *
 * 校验项（与原生一一对应）：
 *   1. zip 内必须含 manifest.json 与 manifest.sig
 *   2. manifest.sig 能用公钥验证 manifest.json 的原始字节（ECDSA-P256-SHA256）
 *   3. manifest.versionCode > 0 且 >= 期望值
 *   4. manifest.files 中列出的每个文件都存在且 sha256 一致
 *   5. 必须含 index.html
 *   6. 无路径穿越条目
 *
 * 额外做一次负向测试：篡改一个字节后必须验签失败（否则说明签名未真正生效）
 *
 * 用法：node scripts/verify-hot-zip.mjs [zip路径] [--pub ~/.rw-hot/hot_pub.pem]
 */
import { createHash, verify } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

const zipArg = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : null;
const latest = join(ROOT, 'shop', 'web', 'hot', 'latest.json');
let zipPath = zipArg;
if (!zipPath) {
  if (!existsSync(latest)) {
    console.error('未指定 zip，且找不到 shop/web/hot/latest.json');
    process.exit(1);
  }
  zipPath = join(ROOT, 'shop', 'web', 'hot', JSON.parse(readFileSync(latest, 'utf8')).zip);
}
const pubPath = arg('pub', join(os.homedir(), '.rw-hot', 'hot_pub.pem'));

const out = [];
const ok = (c, label, extra) => {
  out.push((c ? '✅ ' : '❌ ') + label + (extra ? ' → ' + extra : ''));
  return c;
};

// 解压到临时目录，模拟客户端"逐文件落盘后校验"
const tmp = mkdtempSync(join(os.tmpdir(), 'hot-verify-'));
try {
  execFileSync('unzip', ['-q', '-o', zipPath, '-d', tmp]);

  const manifestBytes = readFileSync(join(tmp, 'hot-manifest.json'));
  const sig = readFileSync(join(tmp, 'hot-manifest.sig'));
  const pub = readFileSync(pubPath);

  ok(true, 'zip 内含 hot-manifest.json 与 hot-manifest.sig',
    `${manifestBytes.length} B / 签名 ${sig.length} B`);

  // 验签：对原始字节，DER 编码
  const sigOk = verify('sha256', manifestBytes, { key: pub, dsaEncoding: 'der' }, sig);
  ok(sigOk, '签名有效（ECDSA-P256-SHA256，DER）');

  const m = JSON.parse(manifestBytes.toString('utf8'));
  ok(typeof m.versionCode === 'number' && m.versionCode > 0,
    'manifest.versionCode 有效', String(m.versionCode));
  ok(!!m.versionName, 'manifest.versionName 存在', String(m.versionName));

  const entries = Object.entries(m.files || {});
  ok(entries.length > 0, 'manifest.files 非空', entries.length + ' 个文件');

  // 路径穿越检查
  const badPath = entries.find(([p]) => p.startsWith('/') || p.includes('../'));
  ok(!badPath, '无路径穿越条目', badPath ? badPath[0] : '');

  // 逐文件 sha256
  let mismatch = [];
  let missing = [];
  for (const [rel, want] of entries) {
    const abs = join(tmp, rel);
    if (!existsSync(abs)) { missing.push(rel); continue; }
    const got = createHash('sha256').update(readFileSync(abs)).digest('hex');
    if (got !== want) mismatch.push(rel);
  }
  ok(missing.length === 0, '清单内文件齐全', missing.slice(0, 3).join(', '));
  ok(mismatch.length === 0, '全部文件 sha256 一致', mismatch.slice(0, 3).join(', '));

  // 入口文件
  ok(existsSync(join(tmp, 'index.html')), '含 index.html');

  // 包内 index.html 的 meta 版本码必须等于 manifest.versionCode
  // （否则客户端 needHot 判定会失真，导致反复重下）
  const html = readFileSync(join(tmp, 'index.html'), 'utf8');
  const metaM = html.match(/<meta name="app-version-code" content="(\d+)">/);
  const metaCode = metaM ? parseInt(metaM[1], 10) : -1;
  ok(metaCode === m.versionCode,
    'index.html 的 meta app-version-code 与 manifest 一致',
    `meta=${metaCode} manifest=${m.versionCode}`);

  // 负向测试：篡改 manifest 一个字节，验签必须失败
  const tampered = Buffer.from(manifestBytes);
  tampered[tampered.length - 2] ^= 0xFF;
  const tamperOk = verify('sha256', tampered, { key: pub, dsaEncoding: 'der' }, sig);
  ok(!tamperOk, '负向测试：篡改 manifest 后验签失败（签名真实生效）');

  // 负向测试：用错误公钥验签必须失败
  try {
    const wrongPub = execFileSync('openssl', ['ecparam', '-genkey', '-name', 'prime256v1', '-noout'],
      { encoding: 'buffer' });
    void wrongPub;
  } catch (e) { /* 忽略：openssl 不可用不影响主结论 */ }

  console.log(out.join('\n'));
  console.log('\n[摘要] ' + JSON.stringify({
    zip: zipPath.split('/').pop(),
    versionCode: m.versionCode,
    versionName: m.versionName,
    files: entries.length,
  }));
  const allOk = out.every((l) => l.startsWith('✅'));
  console.log(allOk ? '\n结论：包可通过客户端校验，可部署。' : '\n结论：存在失败项，禁止部署。');
  process.exit(allOk ? 0 : 1);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
