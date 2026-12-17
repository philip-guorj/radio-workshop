#!/usr/bin/env bash
# 上传「电台工坊」APK 到 radiolist 网站 /var/www/radiolist/web/
# 凭据取自 radio-pwa/.env（同机 <SERVER_IP>，ubuntu 用户，web/ 属主 ubuntu 可写）。
# 用已验证可用的 sshpass -p 方式（-e 在本环境 SSHPASS 传不进 sshpass 会回落 publickey 认证失败）。
# 走 ssh 管道直传（cat | ssh 'cat >'），不依赖 SFTP 子协议。
# server.js 实时 fs.readFile 提供静态，APK 放 web/ 即生效，无需重启服务。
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
APK_NAME="radioworkshop-release.apk"

APK_DIR="/Users/mac/radio-workshop/android/app/build/outputs/apk/release"
APK=$(ls -t "$APK_DIR"/*.apk 2>/dev/null | head -1)
if [ -z "$APK" ]; then echo "[ERROR] 找不到 APK：$APK_DIR"; exit 1; fi
LOCAL_MD5=$(md5 -q "$APK")
echo "上传源：$APK ($(du -h "$APK" | cut -f1))  md5=$LOCAL_MD5"

echo "===== 备份旧 apk（若有）====="
ssh $SSH_OPTS "$USR@$SRV" \
  "ls $RDIR/$APK_NAME 2>/dev/null && cp -a $RDIR/$APK_NAME $RDIR/$APK_NAME.bak.\$(date +%Y%m%d%H%M%S) && echo 已备份旧 apk || echo 无旧 apk"

LOCAL_SIZE=$(stat -f%z "$APK")

# ── 单连接完成「传临时文件 → 校验 → 原子替换」──
#
# 为什么不能直接 `cat > 正式文件`：
#   2026-12-08 曾因上传中途被打断，正式文件被写成 2293760B 的截断包（应为 5155139B），
#   用户下载后无法安装（unzip: cannot find zipfile directory）。
#   改为先写 .tmp，服务端校验 md5 与大小一致后才 mv 覆盖正式文件：
#   任何中断都只影响 .tmp，线上旧包保持可用。
#
# 另外：一次 SSH 会话内完成上传+校验+替换，减少连接数。
#   服务器装有腾讯云主机安全（iptables YJ-FIREWALL-INPUT 链，约 490 个 IP 在 22 端口被 REJECT），
#   短时间密集重连会触发拦截，故必须尽量合并为单次连接。
echo "===== 上传并原子替换（单连接）====="
ssh $SSH_OPTS "$USR@$SRV" "
set -e
D=$RDIR; N=$APK_NAME
cat > \$D/\$N.tmp
R=\$(md5sum \$D/\$N.tmp | awk '{print \$1}')
S=\$(stat -c%s \$D/\$N.tmp)
echo \"远端 \$S 字节 md5=\$R\"
if [ \"\$R\" = \"$LOCAL_MD5\" ] && [ \"\$S\" = \"$LOCAL_SIZE\" ]; then
  mv -f \$D/\$N.tmp \$D/\$N
  echo 'OK_REPLACED'
else
  rm -f \$D/\$N.tmp
  echo 'FAIL_MISMATCH 已删除临时文件，线上旧包未改动'
  exit 9
fi
echo '--- 最终 ---'
ls -la \$D/\$N
" < "$APK"

echo "DONE"
