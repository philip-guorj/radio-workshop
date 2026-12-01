#!/usr/bin/env bash
# 诊断 sshpass + ssh 到 radiolist 服务器的连通性
ENV=/Users/mac/radio-pwa/.env
SRV=$(grep -E '^BR_SSH_SERVER=' "$ENV" | cut -d= -f2- | tr -d '\r')
USR=$(grep -E '^BR_SSH_USER=' "$ENV" | cut -d= -f2- | tr -d '\r')
PASS=$(grep -E '^BR_SSH_PASSWORD=' "$ENV" | cut -d= -f2- | tr -d '\r')
echo "server=$SRV user=$USR 密码长度=${#PASS}"

# 方式1：sshpass -p（直接传密码，避免 env 变量传递歧义）
echo "===== 方式1: sshpass -p + ssh ====="
sshpass -p "$PASS" ssh -o StrictHostKeyChecking=no -o ConnectTimeout=20 -o PreferredAuthentications=password -o PubkeyAuthentication=no \
  "$USR@$SRV" 'echo CONNECTED_OK; hostname; ls -ld /var/www/radiolist/web 2>/dev/null' 2>&1 | head -10
echo "EXIT1=${PIPESTATUS[0]}"
