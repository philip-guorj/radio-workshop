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

echo "===== app-web 部署结果 ====="
ssh $OPTS "$USR@$SRV" "find /var/www/radiolist/app-web -type f 2>/dev/null | wc -l; echo '--- 顶层 ---'; ls /var/www/radiolist/app-web/ 2>/dev/null | head"

echo ""
echo "===== nginx vhost 结构 ====="
ssh $OPTS "$USR@$SRV" "ls /etc/nginx/sites-available/ | grep -i radiolist; echo '--- vhost 全文 ---'; cat /etc/nginx/sites-available/radioworkshop.ccbreeze.cloud 2>/dev/null || cat /etc/nginx/conf.d/*radiolist* 2>/dev/null"
