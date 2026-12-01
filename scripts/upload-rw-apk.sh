#!/usr/bin/env bash
# 上传「电台工坊」APK 到 radiolist 网站 /var/www/radiolist/web/
# 凭据取自 radio-pwa/.env（同机 <SERVER_IP>，ubuntu 用户，web/ 属主 ubuntu 可写）。
# 用已验证可用的 sshpass -p 方式（-e 在本环境 SSHPASS 传不进 sshpass 会回落 publickey 认证失败）。
# 走 ssh 管道直传（cat | ssh 'cat >'），不依赖 SFTP 子协议。
# server.js 实时 fs.readFile 提供静态，APK 放 web/ 即生效，无需重启服务。
set -e

ENV=/Users/mac/radio-pwa/.env
SRV=$(grep -E '^BR_SSH_SERVER=' "$ENV" | cut -d= -f2- | tr -d '\r')
USR=$(grep -E '^BR_SSH_USER=' "$ENV" | cut -d= -f2- | tr -d '\r')
PASS=$(grep -E '^BR_SSH_PASSWORD=' "$ENV" | cut -d= -f2- | tr -d '\r')
SSH_OPTS="-o StrictHostKeyChecking=no -o PubkeyAuthentication=no -o PreferredAuthentications=password -o ConnectTimeout=20"
RDIR=/var/www/radiolist/web
APK_NAME="radioworkshop-release.apk"

APK_DIR="/Users/mac/radio-workshop/android/app/build/outputs/apk/release"
APK=$(ls -t "$APK_DIR"/*.apk 2>/dev/null | head -1)
if [ -z "$APK" ]; then echo "[ERROR] 找不到 APK：$APK_DIR"; exit 1; fi
LOCAL_MD5=$(md5 -q "$APK")
echo "上传源：$APK ($(du -h "$APK" | cut -f1))  md5=$LOCAL_MD5"

echo "===== 备份旧 apk（若有）====="
sshpass -p "$PASS" ssh $SSH_OPTS "$USR@$SRV" \
  "ls $RDIR/$APK_NAME 2>/dev/null && cp -a $RDIR/$APK_NAME $RDIR/$APK_NAME.bak.\$(date +%Y%m%d%H%M%S) && echo 已备份旧 apk || echo 无旧 apk"

echo "===== ssh 管道直传 ====="
sshpass -p "$PASS" ssh $SSH_OPTS "$USR@$SRV" "cat > $RDIR/$APK_NAME" < "$APK"
echo "上传完成"

echo "===== 线上核对（md5 + 大小 + 下载测试）====="
REMOTE_MD5=$(sshpass -p "$PASS" ssh $SSH_OPTS "$USR@$SRV" "md5sum $RDIR/$APK_NAME | awk '{print \$1}'")
echo "线上 md5=$REMOTE_MD5"
if [ "$LOCAL_MD5" = "$REMOTE_MD5" ]; then echo "✅ 本地/线上 md5 一致"; else echo "⚠️ md5 不一致！"; fi
sshpass -p "$PASS" ssh $SSH_OPTS "$USR@$SRV" \
  "echo '--- 大小 ---'; ls -la $RDIR/$APK_NAME; echo '--- 直连 8102 下载测试(状态码/类型) ---'; curl -sI http://127.0.0.1:8102/$APK_NAME | head -4"
echo "DONE"
