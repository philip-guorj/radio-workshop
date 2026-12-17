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
LOCAL_MD5=$(md5 -q "$APK")
echo "备份旧 apk"
ssh $OPTS "$USR@$SRV" "cp -a /var/www/radiolist/web/radioworkshop-release.apk /var/www/radiolist/web/radioworkshop-release.apk.bak.\$(date +%Y%m%d%H%M%S) 2>/dev/null || echo 无旧包"
echo "管道上传新 apk"
ssh $OPTS "$USR@$SRV" "cat > /var/www/radiolist/web/radioworkshop-release.apk" < "$APK"
REMOTE_MD5=$(ssh $OPTS "$USR@$SRV" "md5sum /var/www/radiolist/web/radioworkshop-release.apk | awk '{print \$1}'")
echo "本地 md5=$LOCAL_MD5"
echo "线上 md5=$REMOTE_MD5"
[ "$LOCAL_MD5" = "$REMOTE_MD5" ] && echo "APK 已替换" || echo "md5 不一致"
echo ""
echo "===== 验线上 apk 内置 server.url（应 radioworkshop 域）====="
ssh $OPTS "$USR@$SRV" "cat /var/www/radiolist/web/radioworkshop-release.apk" > /tmp/online-rw.apk
python3 -c "import zipfile,re;z=zipfile.ZipFile('/tmp/online-rw.apk');c=z.read('assets/capacitor.config.json').decode();print('线上 apk server.url:', re.search(r'\"url\":\s*\"([^\"]+)\"',c).group(1))"
