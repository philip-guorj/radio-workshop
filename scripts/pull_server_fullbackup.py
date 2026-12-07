#!/usr/bin/env python3
"""全服务器备份拉取（BR + BW + 未来项目）：服务器 -> 微云异地副本。

拉取内容（服务器 /home/ubuntu/server-backups/ 下当日产物）：
  - www-*.tar.gz        网站与代码（/var/www + /home/ubuntu，排依赖）
  - db-*.sql.gz         pg_dumpall 全库
  - config-*.tar.gz     /etc/nginx /etc/postgresql / .env
  - crontab-ubuntu-*.txt

拓扑：
  1) sftp 下载到 staging，大小校验通过后原子落地到 ~/Documents/Weiyun/ServerBackup/
  2) 同名同大小文件已存在则跳过（省空间）
  3) 保留 14 天窗口，自动清理更早

调度：~/Library/LaunchAgents/com.breezeradio.pull-fullbackup.plist（每日 03:10）
环境变量：
  FULL_REMOTE_DIR    服务器备份目录，默认 /home/ubuntu/server-backups
  FULL_WEIYUN_ROOT   微云副本根，默认 ~/Documents/Weiyun/ServerBackup
  FULL_KEEP_DAYS     保留天数，默认 7

用法：
  python3 scripts/pull_server_fullbackup.py --dry-run   # 只列计划
  python3 scripts/pull_server_fullbackup.py             # 正式执行
退出码：0 正常；1 SSH/落地失败；2 落地根不可写。
"""
import os
import sys
import glob
import shutil
from datetime import datetime

sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__))))
try:
    from ssh_client import get_ssh_client, run
except ImportError:
    print("[fullbackup] 找不到 scripts/ssh_client.py，退出")
    sys.exit(1)

HOME = os.path.expanduser("~")
REMOTE_DIR = os.getenv("FULL_REMOTE_DIR", "/home/ubuntu/server-backups")
WEIYUN_ROOT = os.getenv("FULL_WEIYUN_ROOT", os.path.join(HOME, "Documents/Weiyun", "ServerBackup"))
KEEP_DAYS = int(os.getenv("FULL_KEEP_DAYS", "7"))
PATTERNS = ("www-*.tar.gz", "db-*.sql.gz", "config-*.tar.gz", "crontab-ubuntu-*.txt")
DRY_RUN = "--dry-run" in sys.argv
LOG = os.path.join(HOME, "Library/Logs/breeze-fullbackup.log")


def log(msg):
    line = f"[{datetime.now():%Y-%m-%d %H:%M:%S}] {msg}"
    print(("[dry-run] " if DRY_RUN else "") + line)
    if not DRY_RUN:
        try:
            os.makedirs(os.path.dirname(LOG), exist_ok=True)
            with open(LOG, "a") as f:
                f.write(line + "\n")
        except OSError:
            pass


def list_remote(c, pattern):
    out, _ = run(c, f"ls -1 {REMOTE_DIR}/{pattern} 2>/dev/null")
    return [p for p in (out or "").splitlines() if p.strip()]


def remote_size(c, path):
    out, _ = run(c, f"stat -c %s '{path}' 2>/dev/null")
    try:
        return int((out or "").strip())
    except ValueError:
        return 0


def already_have(root, fname, size):
    p = os.path.join(root, fname)
    if os.path.exists(p) and os.path.getsize(p) == size:
        return p
    return None


def main():
    os.makedirs(WEIYUN_ROOT, exist_ok=True)
    try:
        c = get_ssh_client()
    except Exception as e:
        log(f"SSH 连接失败: {e}")
        sys.exit(1)

    picked = []
    for pat in PATTERNS:
        for rpath in list_remote(c, pat):
            base = os.path.basename(rpath)
            size = remote_size(c, rpath)
            if size <= 0:
                continue
            if already_have(WEIYUN_ROOT, base, size):
                log(f"  跳过 {base}（已存在且同大小 {size}B）")
                continue
            picked.append((base, rpath, size))

    if not DRY_RUN:
        staging = os.path.join(WEIYUN_ROOT, ".staging")
        os.makedirs(staging, exist_ok=True)
        sftp = c.open_sftp()
        for base, rpath, size in picked:
            part = os.path.join(staging, base)
            final = os.path.join(WEIYUN_ROOT, base)
            log(f"  拉取 {base} ({size/1048576:.0f}M)")
            try:
                sftp.get(rpath, part)
                got = os.path.getsize(part)
                if got != size:
                    log(f"  ❌ {base} 大小不符 remote={size} local={got}")
                    os.remove(part)
                    continue
                os.replace(part, final)
                log(f"  ✓ {base} {size/1048576:.0f}M")
            except Exception as e:
                log(f"  ✗ {base} 拉取失败: {e}")
                if os.path.exists(part):
                    os.remove(part)
        # 清理 7 天前的异地副本（按文件名日期戳）
        # 注意：launchd 拉起的进程可能无 ~/Documents/Weiyun 的完全磁盘访问权（TCC），
        # listdir/remove 可能被拒 —— 清理是「尽力而为」，失败不得影响拉取主流程与退出码。
        cutoff = datetime.now()
        import re
        removed = 0
        try:
            from datetime import timedelta
            for f in os.listdir(WEIYUN_ROOT):
                if f.startswith("."):
                    continue
                m = re.search(r"(\d{8}_\d{4})", f)
                if m:
                    try:
                        if cutoff - timedelta(days=KEEP_DAYS) > datetime.strptime(m.group(1), "%Y%m%d_%H%M%S"):
                            try:
                                os.remove(os.path.join(WEIYUN_ROOT, f))
                                removed += 1
                            except OSError as e2:
                                log(f"  跳过清理 {f}（无权限）: {e2.strerror}")
                    except ValueError:
                        pass
            if removed:
                log(f"清理 {removed} 个 >{KEEP_DAYS} 天副本")
        except OSError as e:
            log(f"清理阶段跳过（TCC/权限限制，不影响本次拉取）: {e.strerror}")

    if DRY_RUN:
        log(f"计划拉取 {len(picked)} 个文件")
    else:
        log(f"完成：落地 {len(picked)} 个 → {WEIYUN_ROOT}")
    c.close()


if __name__ == "__main__":
    main()
