#!/usr/bin/env bash
set -e
ENV=/Users/mac/radio-pwa/.env
SRV=$(grep -E '^BR_SSH_SERVER=' "$ENV" | cut -d= -f2- | tr -d '\r')
USR=$(grep -E '^BR_SSH_USER=' "$ENV" | cut -d= -f2- | tr -d '\r')
PASS=$(grep -E '^BR_SSH_PASSWORD=' "$ENV" | cut -d= -f2- | tr -d '\r')
OPTS="-o StrictHostKeyChecking=no -o PubkeyAuthentication=no -o PreferredAuthentications=password -o ConnectTimeout=20"
OUT=/tmp/online-rw.apk
rm -f "$OUT"
sshpass -p "$PASS" ssh $OPTS "$USR@$SRV" "cat /var/www/radiolist/web/radioworkshop-release.apk" > "$OUT"
echo "线上 apk 拉取字节: $(stat -f%z "$OUT" 2>/dev/null || stat -c%s "$OUT")"
python3 - "$OUT" << 'PY'
import zipfile, sys
p=sys.argv[1]
try:
    z=zipfile.ZipFile(p)
except Exception as e:
    print("非 zip / 拉取失败:", e); sys.exit(0)
alln=z.namelist()
pub=[n for n in alln if n.startswith('assets/public/')]
print("内置 assets/public 文件数:", len(pub))
for k in ['assets/public/index.html','assets/public/app.js','assets/public/station-media.js','assets/public/rw-local.js','assets/public/station-data.js','assets/public/styles.css']:
    print("  ", "OK" if k in alln else "缺!", k)
try:
    s=z.read('assets/public/rw-local.js').decode('utf-8','replace')
    sm=z.read('assets/public/station-media.js').decode('utf-8','replace')
    idx=z.read('assets/public/index.html').decode('utf-8','replace')
    print("内置 rw-local.js 含 br-authenticated:", 'br-authenticated' in s)
    print("内置 station-media.js 含 RW_BUILTIN_CAP:", 'RW_BUILTIN_CAP' in sm)
    print("内置 index.html 含 0.1.0:", idx.count('0.1.0'))
except Exception as e:
    print("读内置 js 失败:", e)
try:
    cc=z.read('assets/capacitor.config.json').decode('utf-8','replace')
    print("--- 内置 capacitor.config.json ---")
    print(cc)
except Exception as e:
    print("读 capacitor.config.json 失败:", e)
# 顶层体积
tot=sum(z.getinfo(n).compress_size for n in alln)
print(f"APK 压缩后总体积: {tot/1048576:.2f} MB, 文件总数 {len(alln)}")
PY
