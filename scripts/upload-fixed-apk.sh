#!/usr/bin/env bash
set -e
ENV=/Users/mac/radio-pwa/.env
SRV=$(grep -E '^BR_SSH_SERVER=' "$ENV" | cut -d= -f2- | tr -d '\r')
USR=$(grep -E '^BR_SSH_USER=' "$ENV" | cut -d= -f2- | tr -d '\r')
PASS=$(grep -E '^BR_SSH_PASSWORD=' "$ENV" | cut -d= -f2- | tr -d '\r')
OPTS="-o StrictHostKeyChecking=no -o PubkeyAuthentication=no -o PreferredAuthentications=password -o ConnectTimeout=20"
APK="/Users/mac/radio-workshop/android/app/build/outputs/apk/release/app-release.apk"
LOCAL_MD5=$(md5 -q "$APK")
echo "备份旧 apk"
sshpass -p "$PASS" ssh $OPTS "$USR@$SRV" "cp -a /var/www/radiolist/web/radioworkshop-release.apk /var/www/radiolist/web/radioworkshop-release.apk.bak.\$(date +%Y%m%d%H%M%S) 2>/dev/null || echo 无旧包"
echo "管道上传新 apk"
sshpass -p "$PASS" ssh $OPTS "$USR@$SRV" "cat > /var/www/radiolist/web/radioworkshop-release.apk" < "$APK"
REMOTE_MD5=$(sshpass -p "$PASS" ssh $OPTS "$USR@$SRV" "md5sum /var/www/radiolist/web/radioworkshop-release.apk | awk '{print \$1}'")
echo "本地 md5=$LOCAL_MD5"
echo "线上 md5=$REMOTE_MD5"
[ "$LOCAL_MD5" = "$REMOTE_MD5" ] && echo "APK 已替换" || echo "md5 不一致"
echo ""
echo "===== 验线上 apk 内置 server.url（应 radioworkshop 域）====="
sshpass -p "$PASS" ssh $OPTS "$USR@$SRV" "cat /var/www/radiolist/web/radioworkshop-release.apk" > /tmp/online-rw.apk
python3 -c "import zipfile,re;z=zipfile.ZipFile('/tmp/online-rw.apk');c=z.read('assets/capacitor.config.json').decode();print('线上 apk server.url:', re.search(r'\"url\":\s*\"([^\"]+)\"',c).group(1))"
