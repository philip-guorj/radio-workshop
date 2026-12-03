#!/usr/bin/env bash
set -e
ENV=/Users/mac/radio-pwa/.env
SRV=$(grep -E '^BR_SSH_SERVER=' "$ENV" | cut -d= -f2- | tr -d '\r')
USR=$(grep -E '^BR_SSH_USER=' "$ENV" | cut -d= -f2- | tr -d '\r')
PASS=$(grep -E '^BR_SSH_PASSWORD=' "$ENV" | cut -d= -f2- | tr -d '\r')
OPTS="-o StrictHostKeyChecking=no -o PubkeyAuthentication=no -o PreferredAuthentications=password -o ConnectTimeout=20"
VHOST=/etc/nginx/sites-available/radioworkshop.ccbreeze.cloud
echo "===== 该 vhost 是否被 sites-enabled 软链 ====="
sshpass -p "$PASS" ssh $OPTS "$USR@$SRV" "ls -la /etc/nginx/sites-enabled/ | grep -i 'radioworkshop\|radiolist'"
echo ""
echo "===== vhost 全文 ====="
sshpass -p "$PASS" ssh $OPTS "$USR@$SRV" "cat $VHOST"
