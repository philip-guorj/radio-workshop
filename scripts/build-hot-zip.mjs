#!/usr/bin/env node
/**
 * 构建 Android 热更包：www/ → rw-hot-<versionCode>.zip（含签名清单）
 *
 * 产物布局（部署到站点 /hot/ 目录）：
 *   hot/rw-hot-<code>.zip        热更包（内含全部 www 资源 + hot-manifest.json + hot-manifest.sig）
 *   hot/latest.json              最新热更元信息（供运维核对；App 读的是 app-version.json）
 *
 * 安全模型（与原生 HotUpdater.java 严格对应，任何一侧改动都必须同步另一侧）：
 *   1. manifest.json 是**明文 JSON**，内含 versionCode / versionName / files(相对路径→sha256)
 *   2. manifest.sig 是用私钥对该 JSON **原始字节**做的 ECDSA-P256-SHA256 签名（二进制）
 *   3. 客户端校验顺序：验签 → versionCode 不得低于已应用版本 → 逐文件 sha256 比对
 *
 * 用法：
 *   node scripts/build-hot-zip.mjs                 # 用 build.gradle 的 versionCode
 *   node scripts/build-hot-zip.mjs --code 58       # 显式指定
 *   node scripts/build-hot-zip.mjs --key ~/.rw-hot/hot_key.pem
 *
 * 私钥默认从 ~/.rw-hot/hot_key.pem 读取，绝不进仓库。
 */
import { createHash, sign } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, existsSync, rmSync } from 'node:fs';
import { join, relative, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import os from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WWW = join(ROOT, 'www');
const OUT_DIR = join(ROOT, 'shop', 'web', 'hot');

/** 这些文件不进热更包：体积大且与内容无关，或本身是构建产物 */
const EXCLUDE = new Set([
  'stations_data.js',          // 电台数据由用户导入，不打进包里
]);

/** 必须存在的入口文件 */
const REQUIRED = ['index.html'];

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

function readVersionCode() {
  const explicit = arg('code', null);
  if (explicit) return parseInt(explicit, 10);
  const gradle = readFileSync(join(ROOT, 'android', 'app', 'build.gradle'), 'utf8');
  const m = gradle.match(/versionCode\s+(\d+)/);
  if (!m) throw new Error('无法从 android/app/build.gradle 解析 versionCode');
  return parseInt(m[1], 10);
}

/**
 * 内容版本名以 www/index.html 的 meta[version] 为准 —— 热更包描述的是「内容」，
 * 其版本可能高于安装包（APK 不重新发版时 build.gradle 的 versionName 是旧的）。
 * 仅在其缺失时回退 build.gradle。
 */
/**
 * 内容版本名以 www/index.html 的 meta[version] 为准。
 *
 * 理由：热更包描述的是「内容」，其版本可高于安装包。
 * 当 APK 不重新发版时，build.gradle 的 versionName 仍是旧值，
 * 若用它命名热更包，日志与线上清单会出现「内容 0.18.38 / 包名 0.18.37」的错位。
 * 仅在 index.html 缺失该 meta 时回退 build.gradle。
 */
function readVersionName() {
  const html = readFileSync(join(WWW, 'index.html'), 'utf8');
  const m = html.match(/<meta name="version" content="([^"]+)">/);
  if (m) return m[1];
  const gradle = readFileSync(join(ROOT, 'android', 'app', 'build.gradle'), 'utf8');
  const g = gradle.match(/versionName\s+"([^"]+)"/);
  return g ? g[1] : '0.0.0';
}

/** 递归收集文件（相对路径用 / 分隔，保证跨平台一致） */
function collect(dir, base = dir, out = []) {
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    const st = statSync(abs);
    if (st.isDirectory()) {
      collect(abs, base, out);
    } else {
      const rel = relative(base, abs).split('\\').join('/');
      if (EXCLUDE.has(rel)) continue;
      out.push({ rel, abs, size: st.size });
    }
  }
  return out;
}

function sha256File(abs) {
  return createHash('sha256').update(readFileSync(abs)).digest('hex');
}

/** 同步 index.html 的 meta app-version-code，避免 needHot 判定失真 */
function syncMeta(code) {
  const p = join(WWW, 'index.html');
  let html = readFileSync(p, 'utf8');
  const re = /<meta name="app-version-code" content="(\d+)">/;
  if (!re.test(html)) throw new Error('index.html 缺少 meta[name=app-version-code]');
  const cur = parseInt(html.match(re)[1], 10);
  if (cur === code) return { changed: false, from: cur };
  html = html.replace(re, `<meta name="app-version-code" content="${code}">`);
  writeFileSync(p, html);
  return { changed: true, from: cur };
}

function main() {
  const code = readVersionCode();
  const versionName = readVersionName();
  const keyPath = arg('key', join(os.homedir(), '.rw-hot', 'hot_key.pem'));

  if (!existsSync(keyPath)) {
    console.error(`[ERR] 私钥不存在: ${keyPath}`);
    console.error('      生成：openssl ecparam -genkey -name prime256v1 -noout -out ' + keyPath);
    process.exit(1);
  }

  // 1. 同步 meta（必须与包内 versionCode 一致，否则客户端会反复重下）
  const metaRes = syncMeta(code);
  if (metaRes.changed) {
    console.log(`[meta] app-version-code ${metaRes.from} → ${code}`);
    // meta 改了，index.html 的 sha256 必须重新计算 —— 所以同步放在收集文件之前
  }

  // 2. 收集文件并计算 sha256
  const files = collect(WWW);
  for (const r of REQUIRED) {
    if (!files.some((f) => f.rel === r)) throw new Error(`缺少必需文件: ${r}`);
  }
  const fileMap = {};
  for (const f of files) fileMap[f.rel] = sha256File(f.abs);

  const totalSize = files.reduce((n, f) => n + f.size, 0);
  console.log(`[scan] ${files.length} 个文件, ${(totalSize / 1048576).toFixed(2)} MB`);

  // 3. manifest（明文，字段名与 HotUpdater.java 读取的键一致）
  const manifest = {
    versionCode: code,
    versionName,
    createdAt: new Date().toISOString(),
    fileCount: files.length,
    files: fileMap,
  };
  const manifestBuf = Buffer.from(JSON.stringify(manifest), 'utf8');

  // 4. 用私钥签名 manifest 原始字节（ECDSA P-256 + SHA256）
  const privateKey = readFileSync(keyPath);
  const sig = sign('sha256', manifestBuf, { key: privateKey, dsaEncoding: 'der' });
  console.log(`[sign] ECDSA-P256-SHA256 签名 ${sig.length} 字节`);

  // 5. 组装 staging 目录：www 内容 + manifest.json + manifest.sig
  const staging = join(ROOT, '.hot-staging');
  if (existsSync(staging)) rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  for (const f of files) {
    const dst = join(staging, f.rel);
    mkdirSync(dirname(dst), { recursive: true });
    writeFileSync(dst, readFileSync(f.abs));
  }
  // 文件名必须与 www/manifest.json（PWA 清单）区分，否则会覆盖 PWA 清单
  writeFileSync(join(staging, 'hot-manifest.json'), manifestBuf);
  writeFileSync(join(staging, 'hot-manifest.sig'), sig);

  // 6. 打包（用系统 zip，确保与 Android ZipInputStream 兼容）
  mkdirSync(OUT_DIR, { recursive: true });
  const zipPath = join(OUT_DIR, `rw-hot-${code}.zip`);
  if (existsSync(zipPath)) rmSync(zipPath);
  execFileSync('zip', ['-r', '-q', '-X', zipPath, '.'], { cwd: staging });

  const zipBuf = readFileSync(zipPath);
  const zipSha = createHash('sha256').update(zipBuf).digest('hex');
  console.log(`[zip] ${zipPath}`);
  console.log(`      ${(zipBuf.length / 1048576).toFixed(2)} MB  sha256=${zipSha}`);

  // 7. latest.json（运维核对用）
  writeFileSync(
    join(OUT_DIR, 'latest.json'),
    JSON.stringify({
      versionCode: code,
      versionName,
      zip: `rw-hot-${code}.zip`,
      zipSize: zipBuf.length,
      zipSha256: zipSha,
      fileCount: files.length,
      createdAt: manifest.createdAt,
    }, null, 2)
  );

  rmSync(staging, { recursive: true, force: true });

  // 8. 打印下一步所需的 app-version.json 片段
  console.log('\n[app-version.json] 需包含以下字段：');
  console.log(JSON.stringify({
    versionCode: code,
    versionName,
    zipUrl: `/hot/rw-hot-${code}.zip`,
  }, null, 2));
}

main();
