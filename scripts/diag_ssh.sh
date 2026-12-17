#!/usr/bin/env bash
# 诊断 sshpass + ssh 到 radiolist 服务器的连通性
ENV=/Users/mac/radio-pwa/.env
SRV=$(grep -E '^BR_SSH_SERVER=' "$ENV" | cut -d= -f2- | tr -d '\r')
USR=$(grep -E '^BR_SSH_USER=' "$ENV" | cut -d= -f2- | tr -d '\r')
# 认证已改为 SSH 密钥（~/.ssh/config → 43.159.51.5 → rw-server），不再读取密码
echo "server=$SRV user=$USR 密码长度=${#PASS}"

# 方式1：sshpass -p（直接传密码，避免 env 变量传递歧义）
echo "===== 方式1: sshpass -p + ssh ====="
ssh -o StrictHostKeyChecking=no -o ConnectTimeout=20 \
  "$USR@$SRV" 'echo CONNECTED_OK; hostname; ls -ld /var/www/radiolist/web 2>/dev/null' 2>&1 | head -10
echo "EXIT1=${PIPESTATUS[0]}"
