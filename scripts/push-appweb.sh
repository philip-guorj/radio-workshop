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
tar czf /tmp/rw-appweb.tgz -C /Users/mac/radio-workshop/www --exclude='._*' --exclude='.DS_Store' .
ssh $OPTS "$USR@$SRV" "rm -rf /var/www/radiolist/app-web && mkdir -p /var/www/radiolist/app-web"
scp $OPTS /tmp/rw-appweb.tgz "$USR@$SRV:/tmp/rw-appweb.tgz"
ssh $OPTS "$USR@$SRV" "tar xzf /tmp/rw-appweb.tgz -C /var/www/radiolist/app-web 2>/dev/null && rm -f /tmp/rw-appweb.tgz && echo 已推远程"
echo "远程 app-web 文件数: $(ssh $OPTS "$USR@$SRV" 'find /var/www/radiolist/app-web -type f | wc -l' | tr -d ' ')"
echo ""
echo "===== radioworkshop 域 /app/ 内容新鲜度（应 0.2.0 + v3）====="
echo "index.html 0.2.0: $(curl -s --max-time 15 https://radioworkshop.ccbreeze.cloud/app/index.html | grep -c '0.2.0')"
echo "app-version.json version: $(curl -s --max-time 15 https://radioworkshop.ccbreeze.cloud/app/app-version.json | grep -o '\"version\": *[0-9]*')"
echo "rw-local.js br-authenticated: $(curl -s --max-time 15 https://radioworkshop.ccbreeze.cloud/app/rw-local.js | grep -c br-authenticated)"
echo "DONE"
