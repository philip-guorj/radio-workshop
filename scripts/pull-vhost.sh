#!/usr/bin/env bash
set -e
ENV=/Users/mac/radio-pwa/.env
SRV=$(grep -E '^BR_SSH_SERVER=' "$ENV" | cut -d= -f2- | tr -d '\r')
USR=$(grep -E '^BR_SSH_USER=' "$ENV" | cut -d= -f2- | tr -d '\r')
PASS=$(grep -E '^BR_SSH_PASSWORD=' "$ENV" | cut -d= -f2- | tr -d '\r')
OPTS="-o StrictHostKeyChecking=no -o PubkeyAuthentication=no -o PreferredAuthentications=password -o ConnectTimeout=20"
echo "===== 线上 nginx vhost 全文 ====="
sshpass -p "$PASS" ssh $OPTS "$USR@$SRV" "cat /etc/nginx/sites-available/radiolist.ccbreeze.cloud"
echo ""
echo "===== 该 vhost 是否被 sites-enabled 软链 ====="
sshpass -p "$PASS" ssh $OPTS "$USR@$SRV" "ls -la /etc/nginx/sites-enabled/ | grep -i radiolist"
echo ""
echo "===== nginx -T 里 /app/ 相关 ====="
sshpass -p "$PASS" ssh $OPTS "$USR@$SRV" "echo '$PASS' | sudo -S nginx -T 2>/dev/null | grep -nE 'location /app/|alias|app-web' | head"
