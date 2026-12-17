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
echo "===== sites-available / conf.d 清单 ====="
ssh $OPTS "$USR@$SRV" "ls /etc/nginx/sites-available/ 2>/dev/null; echo '--- conf.d ---'; ls /etc/nginx/conf.d/ 2>/dev/null"
echo ""
echo "===== grep radiolist/app-web/8102/ccbreeze ====="
ssh $OPTS "$USR@$SRV" "grep -rln 'radiolist\|app-web\|8102\|ccbreeze' /etc/nginx/sites-available/ /etc/nginx/conf.d/ 2>/dev/null || echo '(无命中)'"
