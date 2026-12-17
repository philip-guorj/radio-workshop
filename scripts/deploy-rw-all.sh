#!/usr/bin/env bash
# 认证方式：优先走 SSH 密钥（~/.ssh/config 已为 43.159.51.5 指定 IdentityFile）。
# 历史：此处曾强制 -o PubkeyAuthentication=no -o PreferredAuthentications=password，
# 即在脚本层禁用公钥、只允许密码。服务器关闭密码认证后这种写法会全部失效，
# 故移除。sshpass 保留：密码若被禁用会被 ssh 忽略，不影响密钥认证。
set -e
ENV=/Users/mac/radio-pwa/.env
SRV=$(grep -E '^BR_SSH_SERVER=' "$ENV" | cut -d= -f2- | tr -d '\r')
USR=$(grep -E '^BR_SSH_USER=' "$ENV" | cut -d= -f2- | tr -d '\r')
# 认证已改为 SSH 密钥（~/.ssh/config → 43.159.51.5 → rw-server），不再读取密码
OPTS="-o StrictHostKeyChecking=no -o ConnectTimeout=20"
APK="/Users/mac/radio-workshop/android/app/build/outputs/apk/release/app-release.apk"

SSH() { ssh $OPTS "$USR@$SRV" "$1"; }

echo "===== 1. 全量推 www → 远程 app-web（含 本地库优先+50+0.1.0+修复）====="
tar czf /tmp/rw-appweb.tgz -C /Users/mac/radio-workshop/www --exclude='._*' --exclude='.DS_Store' .
SSH "rm -rf /var/www/radiolist/app-web && mkdir -p /var/www/radiolist/app-web" < /dev/null
scp $OPTS /tmp/rw-appweb.tgz "$USR@$SRV:/tmp/rw-appweb.tgz"
SSH "tar xzf /tmp/rw-appweb.tgz -C /var/www/radiolist/app-web 2>/dev/null && echo 已解压 && rm -f /tmp/rw-appweb.tgz"
echo "远程 app-web 文件数: $(SSH 'find /var/www/radiolist/app-web -type f | wc -l' | tr -d ' ')"

echo ""
echo "===== 2. 传新 APK（备份旧 + 管道 + md5 对比）====="
LOCAL_MD5=$(md5 -q "$APK")
SSH "cp -a /var/www/radiolist/web/radioworkshop-release.apk /var/www/radiolist/web/radioworkshop-release.apk.bak.\$(date +%Y%m%d%H%M%S) 2>/dev/null || echo 无旧包"
ssh $OPTS "$USR@$SRV" "cat > /var/www/radiolist/web/radioworkshop-release.apk" < "$APK"
REMOTE_MD5=$(SSH "md5sum /var/www/radiolist/web/radioworkshop-release.apk | awk '{print \$1}'")
echo "本地 md5=$LOCAL_MD5  线上 md5=$REMOTE_MD5"
[ "$LOCAL_MD5" = "$REMOTE_MD5" ] && echo "✅ APK 已替换（$(ls -la "$APK" | awk '{print $5/1048576}') MB）" || echo "⚠️ APK md5 不一致"

echo ""
echo "===== 3. 远程 /app/ 校验（老非重开 App 即拿到新版）====="
echo "-- station-media.js 含 RW_BUILTIN_CAP: $(curl -s --max-time 15 https://radioworkshop.ccbreeze.cloud/app/station-media.js | grep -c RW_BUILTIN_CAP)"
echo "-- index.html 含 0.1.0: $(curl -s --max-time 15 https://radioworkshop.ccbreeze.cloud/app/index.html | grep -c '0.1.0')"
echo "-- app-version.json: $(curl -s --max-time 15 https://radioworkshop.ccbreeze.cloud/app/app-version.json)"
echo "-- rw-local.js 含 br-authenticated: $(curl -s --max-time 15 https://radioworkshop.ccbreeze.cloud/app/rw-local.js | grep -c 'br-authenticated')"
echo "DONE"
