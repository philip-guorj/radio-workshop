#!/usr/bin/env bash
# ============================================================================
# Mac 侧：把「全服务器每日备份」从腾讯云服务器拉取到本机异地副本
# 目标：~/Documents/Weiyun/ServerBackup/（与现有 BRbackup 同思路）
# 保留：14 天（自动清理更早）
# 凭据：复用 /Users/mac/radio-pwa/.env（SRV/USR/PASS）
# 触发：launchd 每日 03:00，或手动 `bash sync-server-backup.sh`
# ============================================================================
set -uo pipefail
ENV=/Users/mac/radio-pwa/.env
DEST="$HOME/Documents/Weiyun/ServerBackup"
KEEP_DAYS=14
mkdir -p "$DEST"

SRV=$(grep -E '^BR_SSH_SERVER=' "$ENV" | cut -d= -f2- | tr -d '\r')
USR=$(grep -E '^BR_SSH_USER=' "$ENV" | cut -d= -f2- | tr -d '\r')
PASS=$(grep -E '^BR_SSH_PASSWORD=' "$ENV" | cut -d= -f2- | tr -d '\r')
[ -n "$SRV" ] && [ -n "$USR" ] && [ -n "$PASS" ] || { echo "缺凭据（$ENV）"; exit 1; }

SSHOPTS=(-o StrictHostKeyChecking=no -o PubkeyAuthentication=no -o PreferredAuthentications=password -o ConnectTimeout=30)

list_remote() {
  sshpass -p "$PASS" ssh "${SSHOPTS[@]}" "$USR@$SRV" \
    "ls -1 /home/ubuntu/server-backups/$1 2>/dev/null" 2>/dev/null
}

echo "[$(date '+%F %T')] 拉取 $SRV 全服务器备份 → $DEST"
# 拉最近 4 天产物（服务器保留 3 天，多 1 天缓冲），已存在则跳过
for pat in 'www-*.tar.gz' 'db-*.sql.gz' 'config-*.tar.gz' 'crontab-ubuntu-*.txt'; do
  while IFS= read -r f; do
    [ -z "$f" ] && continue
    base=$(basename "$f")
    if [ ! -f "$DEST/$base" ]; then
      echo "  拉取 $base"
      if sshpass -p "$PASS" scp "${SSHOPTS[@]}" "$USR@$SRV:/home/ubuntu/server-backups/$base" "$DEST/$base" 2>/dev/null; then
        echo "    ✓ $(du -h "$DEST/$base" | cut -f1)"
      else
        echo "    ✗ 拉取失败 $base"
      fi
    fi
  done < <(list_remote "$pat")
done

# 清理 14 天前的异地副本
find "$DEST" -maxdepth 1 -type f -mtime +$KEEP_DAYS -delete 2>/dev/null
echo "[$(date '+%F %T')] 完成。当前异地副本："
ls -la "$DEST" 2>/dev/null | grep -vE '^total|^d|^ *$' | awk '{print "  "$5, $9}'
