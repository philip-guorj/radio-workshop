#!/usr/bin/env bash
set -e
ENV=/Users/mac/radio-pwa/.env
SRV=$(grep -E '^BR_SSH_SERVER=' "$ENV" | cut -d= -f2- | tr -d '\r')
USR=$(grep -E '^BR_SSH_USER=' "$ENV" | cut -d= -f2- | tr -d '\r')
PASS=$(grep -E '^BR_SSH_PASSWORD=' "$ENV" | cut -d= -f2- | tr -d '\r')
OPTS="-o StrictHostKeyChecking=no -o PubkeyAuthentication=no -o PreferredAuthentications=password -o ConnectTimeout=20"
tar czf /tmp/rw-appweb.tgz -C /Users/mac/radio-workshop/www --exclude='._*' --exclude='.DS_Store' .
sshpass -p "$PASS" ssh $OPTS "$USR@$SRV" "rm -rf /var/www/radiolist/app-web && mkdir -p /var/www/radiolist/app-web"
sshpass -p "$PASS" scp $OPTS /tmp/rw-appweb.tgz "$USR@$SRV:/tmp/rw-appweb.tgz"
sshpass -p "$PASS" ssh $OPTS "$USR@$SRV" "tar xzf /tmp/rw-appweb.tgz -C /var/www/radiolist/app-web 2>/dev/null && rm -f /tmp/rw-appweb.tgz && echo 已推远程"
echo "远程 app-web 文件数: $(sshpass -p "$PASS" ssh $OPTS "$USR@$SRV" 'find /var/www/radiolist/app-web -type f | wc -l' | tr -d ' ')"
echo ""
echo "===== radioworkshop 域 /app/ 内容新鲜度（应 0.2.0 + v3）====="
echo "index.html 0.2.0: $(curl -s --max-time 15 https://radioworkshop.ccbreeze.cloud/app/index.html | grep -c '0.2.0')"
echo "app-version.json version: $(curl -s --max-time 15 https://radioworkshop.ccbreeze.cloud/app/app-version.json | grep -o '\"version\": *[0-9]*')"
echo "rw-local.js br-authenticated: $(curl -s --max-time 15 https://radioworkshop.ccbreeze.cloud/app/rw-local.js | grep -c br-authenticated)"
echo "DONE"
