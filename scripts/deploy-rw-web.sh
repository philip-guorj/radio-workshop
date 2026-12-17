#!/usr/bin/env bash
# 部署 radiolist 商店前端 5 文件（index.html / shop.js / styles.css / sw.js / app-version.json）到线上
# sw.js 是「自毁 Service Worker」：清掉访客浏览器里根作用域残留的旧 App SW，
# 否则商店页会被缓存里的 App 页面/样式顶掉（2026-12-06 线上事故）。
# app-version.json 是 App 更新检查读的清单（getUpdateHost()+'/app-version.json' 落在根路径），
# 必须与 /app/ 那份、与实际分发的 APK apkCode 三者一致，否则更新提示会误判。
# 纯静态：server.js 实时 readFile，改完即生效，无需重启 systemd 服务。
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
RDIR=/var/www/radiolist/web
WEB=/Users/mac/radio-workshop/shop/web
FILES="index.html shop.js styles.css sw.js app-version.json"

echo "===== 上传 ${FILES}（ssh 管道）====="
for f in $FILES; do
  local_md5=$(md5 -q "$WEB/$f")
  ssh $SSH_OPTS "$USR@$SRV" "cat > $RDIR/$f" < "$WEB/$f"
  remote_md5=$(ssh $SSH_OPTS "$USR@$SRV" "md5sum $RDIR/$f | awk '{print \$1}'")
  if [ "$local_md5" = "$remote_md5" ]; then echo "✅ $f md5 一致 ($local_md5)"; else echo "⚠️ $f md5 不一致 local=$local_md5 remote=$remote_md5"; fi
done

echo "===== 验证线上：下载卡片 + 4 个 i18n key 是否都到位 ====="
ssh $SSH_OPTS "$USR@$SRV" \
  "grep -c 'app-dl' $RDIR/index.html | sed 's/^/index.html app-dl 行数: /'; \
   grep -c 'appDl' $RDIR/shop.js | sed 's/^/shop.js appDl key 数: /'; \
   grep -c 'app-dl' $RDIR/styles.css | sed 's/^/styles.css app-dl 行数: /'; \
   grep -c 'cart-bar' $RDIR/styles.css | sed 's/^/styles.css cart-bar 行数（商店样式，应为正数）: /'; \
   grep -c 'app-container' $RDIR/styles.css | sed 's/^/styles.css app-container 行数（App 样式，应为 0）: /'; \
   ls -la $RDIR/radioworkshop-release.apk"

echo "===== 公网验证：卡片渲染 + APK 直链（经 Cloudflare）====="
# 取线上 index.html 确认含下载卡片
ssh $SSH_OPTS "$USR@$SRV" "curl -s http://127.0.0.1:8102/ | grep -o 'app-dl' | head -1" && echo "(源站已含 app-dl)"
curl -sI --max-time 20 https://radioworkshop.ccbreeze.cloud/radioworkshop-release.apk | head -3
echo "DONE"
