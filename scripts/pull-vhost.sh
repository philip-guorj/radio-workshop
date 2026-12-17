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
echo "===== 线上 nginx vhost 全文 ====="
ssh $OPTS "$USR@$SRV" "cat /etc/nginx/sites-available/radiolist.ccbreeze.cloud"
echo ""
echo "===== 该 vhost 是否被 sites-enabled 软链 ====="
ssh $OPTS "$USR@$SRV" "ls -la /etc/nginx/sites-enabled/ | grep -i radiolist"
echo ""
echo "===== nginx -T 里 /app/ 相关 ====="
ssh $OPTS "$USR@$SRV" "echo '$PASS' | sudo -S nginx -T 2>/dev/null | grep -nE 'location /app/|alias|app-web' | head"
