#!/usr/bin/env bash
# 部署「电台工坊」远程 web 到 radiolist /app/（nginx 直读文件，零 node 改动，不重启商店）
# 认证方式：优先走 SSH 密钥（~/.ssh/config 已为 43.159.51.5 指定 IdentityFile）。
# 历史：此处曾强制 -o PubkeyAuthentication=no -o PreferredAuthentications=password，
# 即在脚本层禁用公钥、只允许密码。服务器关闭密码认证后这种写法会全部失效，
# 故移除。sshpass 保留：密码若被禁用会被 ssh 忽略，不影响密钥认证。
set -e

ENV=/Users/mac/radio-pwa/.env
SRV=$(grep -E '^BR_SSH_SERVER=' "$ENV" | cut -d= -f2- | tr -d '\r')
USR=$(grep -E '^BR_SSH_USER=' "$ENV" | cut -d= -f2- | tr -d '\r')
# 认证已改为 SSH 密钥（~/.ssh/config → 43.159.51.5 → rw-server），不再读取密码
SSH_OPTS="-o StrictHostKeyChecking=no -o ConnectTimeout=20"

APPWEB="/var/www/radiolist/app-web"
SRC="/Users/mac/radio-workshop/www"

echo "===== 1. 部署 www/ → $APPWEB ====="
# 清空线上 app-web 后全量拷
ssh $SSH_OPTS "$USR@$SRV" "rm -rf $APPWEB && mkdir -p $APPWEB"
# 打包上传（排除 .git 等）
tar czf /tmp/rw-app-web.tgz -C "$SRC" .
ssh $SSH_OPTS "$USR@$SRV" "tar xzf - -C $APPWEB" < /tmp/rw-app-web.tgz
echo "文件数：$(ssh $SSH_OPTS "$USR@$SRV" "find $APPWEB -type f | wc -l")"

echo "===== 2. 看现有 nginx vhost 结构 ====="
ssh $SSH_OPTS "$USR@$SRV" \
  "cat /etc/nginx/sites-available/radioworkshop.ccbreeze.cloud 2>/dev/null | head -50 || echo '找不到 vhost 文件，列 sites-available'; ls /etc/nginx/sites-available/ | grep -i radio"

echo "DONE"
