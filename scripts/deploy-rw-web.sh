#!/usr/bin/env bash
# 部署 radiolist 商店前端 3 文件（index.html / shop.js / styles.css）到线上
# 纯静态：server.js 实时 readFile，改完即生效，无需重启 systemd 服务。
set -e

ENV=/Users/mac/radio-pwa/.env
SRV=$(grep -E '^BR_SSH_SERVER=' "$ENV" | cut -d= -f2- | tr -d '\r')
USR=$(grep -E '^BR_SSH_USER=' "$ENV" | cut -d= -f2- | tr -d '\r')
PASS=$(grep -E '^BR_SSH_PASSWORD=' "$ENV" | cut -d= -f2- | tr -d '\r')
SSH_OPTS="-o StrictHostKeyChecking=no -o PubkeyAuthentication=no -o PreferredAuthentications=password -o ConnectTimeout=20"
RDIR=/var/www/radiolist/web
WEB=/Users/mac/radio-workshop/shop/web
FILES="index.html shop.js styles.css"

echo "===== 上传 3 文件（ssh 管道）====="
for f in $FILES; do
  local_md5=$(md5 -q "$WEB/$f")
  sshpass -p "$PASS" ssh $SSH_OPTS "$USR@$SRV" "cat > $RDIR/$f" < "$WEB/$f"
  remote_md5=$(sshpass -p "$PASS" ssh $SSH_OPTS "$USR@$SRV" "md5sum $RDIR/$f | awk '{print \$1}'")
  if [ "$local_md5" = "$remote_md5" ]; then echo "✅ $f md5 一致 ($local_md5)"; else echo "⚠️ $f md5 不一致 local=$local_md5 remote=$remote_md5"; fi
done

echo "===== 验证线上：下载卡片 + 4 个 i18n key 是否都到位 ====="
sshpass -p "$PASS" ssh $SSH_OPTS "$USR@$SRV" \
  "grep -c 'app-dl' $RDIR/index.html | sed 's/^/index.html app-dl 行数: /'; \
   grep -c 'appDl' $RDIR/shop.js | sed 's/^/shop.js appDl key 数: /'; \
   grep -c 'app-dl' $RDIR/styles.css | sed 's/^/styles.css app-dl 行数: /'; \
   ls -la $RDIR/radioworkshop-release.apk"

echo "===== 公网验证：卡片渲染 + APK 直链（经 Cloudflare）====="
# 取线上 index.html 确认含下载卡片
sshpass -p "$PASS" ssh $SSH_OPTS "$USR@$SRV" "curl -s http://127.0.0.1:8102/ | grep -o 'app-dl' | head -1" && echo "(源站已含 app-dl)"
curl -sI --max-time 20 https://radioworkshop.ccbreeze.cloud/radioworkshop-release.apk | head -3
echo "DONE"
