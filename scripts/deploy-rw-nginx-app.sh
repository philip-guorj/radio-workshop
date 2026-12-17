#!/usr/bin/env bash
# 部署 radiolist nginx vhost：加 /app/ 静态 location（指向 app-web），reload，验证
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
VHOST_CONF=/Users/mac/radio-workshop/scripts/radiolist-vhost.conf
REMOTE_VHOST="/etc/nginx/sites-available/radioworkshop.ccbreeze.cloud"

echo "===== 上传新 vhost（先备份线上现网版）====="
ssh $OPTS "$USR@$SRV" "cp -a $REMOTE_VHOST ${REMOTE_VHOST}.bak.\$(date +%Y%m%d%H%M%S) && echo 已备份现网 vhost"
scp $OPTS "$VHOST_CONF" "$USR@$SRV:/tmp/radiolist-vhost.new"
# 用 echo PASS | sudo -S 方式覆盖
ssh $OPTS "$USR@$SRV" "echo '$PASS' | sudo -S cp /tmp/radiolist-vhost.new $REMOTE_VHOST && echo 已替换 vhost"

echo "===== 校验 nginx 语法 + reload ====="
ssh $OPTS "$USR@$SRV" "echo '$PASS' | sudo -S nginx -t && echo '$PASS' | sudo -S systemctl reload nginx && echo 'nginx reloaded OK'"

echo "===== 验证 /app/ 直连（8102 经 nginx）====="
curl -sI --max-time 20 https://radioworkshop.ccbreeze.cloud/app/ | head -5
echo "--- /app/index.html 是否返回 HTML ---"
curl -s --max-time 20 https://radioworkshop.ccbreeze.cloud/app/index.html | head -c 200
echo ""
echo "DONE"
