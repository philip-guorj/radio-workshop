#!/usr/bin/env bash
set -e
ENV=/Users/mac/radio-pwa/.env
SRV=$(grep -E '^BR_SSH_SERVER=' "$ENV" | cut -d= -f2- | tr -d '\r')
USR=$(grep -E '^BR_SSH_USER=' "$ENV" | cut -d= -f2- | tr -d '\r')
PASS=$(grep -E '^BR_SSH_PASSWORD=' "$ENV" | cut -d= -f2- | tr -d '\r')
OPTS="-o StrictHostKeyChecking=no -o PubkeyAuthentication=no -o PreferredAuthentications=password -o ConnectTimeout=20"

echo "===== app-web 部署结果 ====="
sshpass -p "$PASS" ssh $OPTS "$USR@$SRV" "find /var/www/radiolist/app-web -type f 2>/dev/null | wc -l; echo '--- 顶层 ---'; ls /var/www/radiolist/app-web/ 2>/dev/null | head"

echo ""
echo "===== nginx vhost 结构 ====="
sshpass -p "$PASS" ssh $OPTS "$USR@$SRV" "ls /etc/nginx/sites-available/ | grep -i radiolist; echo '--- vhost 全文 ---'; cat /etc/nginx/sites-available/radioworkshop.ccbreeze.cloud 2>/dev/null || cat /etc/nginx/conf.d/*radiolist* 2>/dev/null"
