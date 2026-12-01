#!/usr/bin/env bash
# 拉线上 radiolist server.js 看真实结构 + 确认线上 web/ 目录（基于线上版加 /app/ 路由）
set -e
ENV=/Users/mac/radio-pwa/.env
SRV=$(grep -E '^BR_SSH_SERVER=' "$ENV" | cut -d= -f2- | tr -d '\r')
USR=$(grep -E '^BR_SSH_USER=' "$ENV" | cut -d= -f2- | tr -d '\r')
PASS=$(grep -E '^BR_SSH_PASSWORD=' "$ENV" | cut -d= -f2- | tr -d '\r')
SSH_OPTS="-o StrictHostKeyChecking=no -o PubkeyAuthentication=no -o PreferredAuthentications=password -o ConnectTimeout=20"

echo "===== 线上 server.js 的静态路由段（看 WEB/静态部分长啥样）====="
sshpass -p "$PASS" ssh $SSH_OPTS "$USR@$SRV" \
  'grep -n "WEB\|PACKAGES\|静态\|path.join(WEB\|fp === \"/\"\|readFile(file" /var/www/radiolist/server/server.js | head -20'

echo ""
echo "===== 线上是否已有 /app/ 路由？===== "
sshpass -p "$PASS" ssh $SSH_OPTS "$USR@$SRV" \
  'grep -n "app-web\|/app/\|APPWEB" /var/www/radiolist/server/server.js | head || echo "(线上 server.js 尚无 /app/ 路由)"'

echo ""
echo "===== 线上 radiolist 目录布局 ====="
sshpass -p "$PASS" ssh $SSH_OPTS "$USR@$SRV" \
  'ls /var/www/radiolist/; echo "--- web/ 顶层 ---"; ls /var/www/radiolist/web/ | head'

echo ""
echo "===== 线上 server.js 总行数 + md5 ====="
sshpass -p "$PASS" ssh $SSH_OPTS "$USR@$SRV" \
  'wc -l /var/www/radiolist/server/server.js; md5sum /var/www/radiolist/server/server.js'

# 拉一份线上 server.js 到本地作 patch 基座
sshpass -p "$PASS" scp $SSH_OPTS "$USR@$SRV:/var/www/radiolist/server/server.js" /tmp/rw_online_server.js
echo "已拉取线上 server.js → /tmp/rw_online_server.js ($(wc -l </tmp/rw_online_server.js) 行)"
