#!/usr/bin/env python3
"""
RadioWorkshop · 离线导出 master 池（只读寰宇听风库，不连 br-api）

用途：构建期一次性从 radiobreeze.stations 导出可出声活跃台，作为
      build-all-packs.py 的切包原料。导出后 App / 商店都不再连库。

隔离声明：
  - 本脚本只在卖家本机运行，产物是离线 JSON 文件；不进 App 包、不被 App 运行时调用。
  - 只读 SELECT，不写库、不改表。
  - SSH 凭据从 /Users/mac/radio-pwa/.env 读取（唯一凭据源），不复制到本项目。

用法：
  /usr/bin/python3 scripts/export-master.py                      # 全量 audio_ok 活跃台
  /usr/bin/python3 scripts/export-master.py --limit 1000         # 抽样
  /usr/bin/python3 scripts/export-master.py --out shop/master/rw-full.json
"""
import argparse
import base64
import datetime
import json
import os
import sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CRED_ENV = '/Users/mac/radio-pwa/.env'
DB = 'radiobreeze'

# 切包所需字段（tags 用服务端同口径 COALESCE(NULLIF(tags_enriched,''),tags)）
SELECT = (
    "json_build_object("
    "'name',COALESCE(name,''),"
    "'url',COALESCE(NULLIF(url_resolved,''),url,''),"
    "'url_resolved',COALESCE(NULLIF(url_resolved,''),url,''),"
    "'country',COALESCE(country,''),"
    "'countrycode',COALESCE(countrycode,''),"
    "'state',COALESCE(state,''),"
    "'language',COALESCE(language,''),"
    "'languagecodes',COALESCE(languagecodes,''),"
    "'tags',COALESCE(NULLIF(tags_enriched,''),tags,''),"
    "'stream_type',COALESCE(stream_type,''),"
    "'codec',COALESCE(codec,''),"
    "'bitrate',COALESCE(bitrate,0),"
    "'favicon',COALESCE(favicon,''),"
    "'homepage',COALESCE(homepage,''),"
    "'quality_score',COALESCE(quality_score,0),"
    "'audio_ok',COALESCE(audio_ok,FALSE),"
    "'hls',COALESCE(hls,0),"
    "'clickcount',COALESCE(clickcount,0)"
    ")"
)


def ssh():
    from dotenv import load_dotenv
    load_dotenv(CRED_ENV)
    import paramiko
    server = os.getenv('BR_SSH_SERVER', '<SERVER_IP>')
    user = os.getenv('BR_SSH_USER', 'ubuntu')
    # 认证改为密钥优先（服务器已关闭 PasswordAuthentication）。
    # 原写法 `key = BR_SSH_KEY if not pwd else None` 会在配置密码时反而禁用密钥，
    # 密码失效后必然连接失败；现只要密钥文件存在就走密钥，与密码配置无关。
    key = os.getenv('BR_SSH_KEY') or os.path.expanduser('~/.ssh/rw-server')
    if not os.path.isfile(key):
        key = None
    pwd = None if key else os.getenv('BR_SSH_PASSWORD', '')
    c = paramiko.SSHClient()
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    print('🔌 连接 %s@%s ... 认证方式: %s' % (user, server, '密钥' if key else '密码（回退）'))
    c.connect(server, username=user, password=pwd, timeout=20,
              allow_agent=False, look_for_keys=False, key_filename=key)
    print('✅ SSH 连接成功')
    return c


def fetch(limit, timeout):
    sql = ('SELECT %s FROM stations WHERE is_active=TRUE AND audio_ok=TRUE '
           'ORDER BY clickcount DESC NULLS LAST, quality_score DESC NULLS LAST') % SELECT
    if limit:
        sql += ' LIMIT %d' % int(limit)
    b64 = base64.b64encode(sql.encode('utf-8')).decode('ascii')
    c = ssh()
    try:
        stdin, stdout, stderr = c.exec_command(
            'echo "%s" | base64 -d | sudo -u postgres psql -X -d %s -At' % (b64, DB),
            timeout=timeout)
        out = stdout.read().decode('utf-8', errors='replace')
        err = stderr.read().decode('utf-8', errors='replace')
    finally:
        c.close()
    if 'ERROR' in err:
        raise SystemExit('psql 执行失败:\n' + err[:500])
    rows = []
    for line in out.split('\n'):
        line = line.strip()
        if not line.startswith('{'):
            continue
        try:
            rows.append(json.loads(line))
        except Exception:
            continue
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--timeout', type=int, default=300)
    ap.add_argument('--out', default='shop/master/rw-full.json')
    args = ap.parse_args()

    rows = fetch(args.limit, args.timeout)
    if not rows:
        raise SystemExit('没有导出任何台')
    payload = {
        'source': 'radiobreeze.stations / offline export',
        'exported_at': datetime.datetime.now().isoformat(timespec='seconds'),
        'count': len(rows),
        'stations': rows,
    }
    out = args.out if os.path.isabs(args.out) else os.path.join(BASE, args.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, 'w', encoding='utf-8') as f:
        json.dump(payload, f, ensure_ascii=False, separators=(',', ':'))
    print('✅ 导出 %d 台 → %s (%.1f MB)' % (len(rows), out, os.path.getsize(out) / 1048576))


if __name__ == '__main__':
    main()
