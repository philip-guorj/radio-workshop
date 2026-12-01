#!/usr/bin/env bash
# 部署「电台工坊」远程 web 到 radiolist /app/（nginx 直读文件，零 node 改动，不重启商店）
set -e

ENV=/Users/mac/radio-pwa/.env
SRV=$(grep -E '^BR_SSH_SERVER=' "$ENV" | cut -d= -f2- | tr -d '\r')
USR=$(grep -E '^BR_SSH_USER=' "$ENV" | cut -d= -f2- | tr -d '\r')
PASS=$(grep -E '^BR_SSH_PASSWORD=' "$ENV" | cut -d= -f2- | tr -d '\r')
SSH_OPTS="-o StrictHostKeyChecking=no -o PubkeyAuthentication=no -o PreferredAuthentications=password -o ConnectTimeout=20"

APPWEB="/var/www/radiolist/app-web"
SRC="/Users/mac/radio-workshop/www"

echo "===== 1. 部署 www/ → $APPWEB ====="
# 清空线上 app-web 后全量拷
sshpass -p "$PASS" ssh $SSH_OPTS "$USR@$SRV" "rm -rf $APPWEB && mkdir -p $APPWEB"
# 打包上传（排除 .git 等）
tar czf /tmp/rw-app-web.tgz -C "$SRC" .
sshpass -p "$PASS" ssh $SSH_OPTS "$USR@$SRV" "tar xzf - -C $APPWEB" < /tmp/rw-app-web.tgz
echo "文件数：$(sshpass -p "$PASS" ssh $SSH_OPTS "$USR@$SRV" "find $APPWEB -type f | wc -l")"

echo "===== 2. 看现有 nginx vhost 结构 ====="
sshpass -p "$PASS" ssh $SSH_OPTS "$USR@$SRV" \
  "cat /etc/nginx/sites-available/radioworkshop.ccbreeze.cloud 2>/dev/null | head -50 || echo '找不到 vhost 文件，列 sites-available'; ls /etc/nginx/sites-available/ | grep -i radio"

echo "DONE"
