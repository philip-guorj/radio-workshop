#!/usr/bin/env bash
set -e
ENV=/Users/mac/radio-pwa/.env
SRV=$(grep -E '^BR_SSH_SERVER=' "$ENV" | cut -d= -f2- | tr -d '\r')
USR=$(grep -E '^BR_SSH_USER=' "$ENV" | cut -d= -f2- | tr -d '\r')
PASS=$(grep -E '^BR_SSH_PASSWORD=' "$ENV" | cut -d= -f2- | tr -d '\r')
OPTS="-o StrictHostKeyChecking=no -o PubkeyAuthentication=no -o PreferredAuthentications=password -o ConnectTimeout=20"
echo "===== sites-available / conf.d 清单 ====="
sshpass -p "$PASS" ssh $OPTS "$USR@$SRV" "ls /etc/nginx/sites-available/ 2>/dev/null; echo '--- conf.d ---'; ls /etc/nginx/conf.d/ 2>/dev/null"
echo ""
echo "===== grep radiolist/app-web/8102/ccbreeze ====="
sshpass -p "$PASS" ssh $OPTS "$USR@$SRV" "grep -rln 'radiolist\|app-web\|8102\|ccbreeze' /etc/nginx/sites-available/ /etc/nginx/conf.d/ 2>/dev/null || echo '(无命中)'"
