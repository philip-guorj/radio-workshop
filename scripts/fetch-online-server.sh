#!/usr/bin/env bash
# 拉线上 radiolist server.js 看真实结构 + 确认线上 web/ 目录（基于线上版加 /app/ 路由）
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

echo "===== 线上 server.js 的静态路由段（看 WEB/静态部分长啥样）====="
ssh $SSH_OPTS "$USR@$SRV" \
  'grep -n "WEB\|PACKAGES\|静态\|path.join(WEB\|fp === \"/\"\|readFile(file" /var/www/radiolist/server/server.js | head -20'

echo ""
echo "===== 线上是否已有 /app/ 路由？===== "
ssh $SSH_OPTS "$USR@$SRV" \
  'grep -n "app-web\|/app/\|APPWEB" /var/www/radiolist/server/server.js | head || echo "(线上 server.js 尚无 /app/ 路由)"'

echo ""
echo "===== 线上 radiolist 目录布局 ====="
ssh $SSH_OPTS "$USR@$SRV" \
  'ls /var/www/radiolist/; echo "--- web/ 顶层 ---"; ls /var/www/radiolist/web/ | head'

echo ""
echo "===== 线上 server.js 总行数 + md5 ====="
ssh $SSH_OPTS "$USR@$SRV" \
  'wc -l /var/www/radiolist/server/server.js; md5sum /var/www/radiolist/server/server.js'

# 拉一份线上 server.js 到本地作 patch 基座
scp $SSH_OPTS "$USR@$SRV:/var/www/radiolist/server/server.js" /tmp/rw_online_server.js
echo "已拉取线上 server.js → /tmp/rw_online_server.js ($(wc -l </tmp/rw_online_server.js) 行)"
