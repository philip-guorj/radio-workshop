#!/usr/bin/env python3
"""
RadioWorkshop 商店 · 服务器端每日重建（在 BR 服务器 43.159.51.5 上运行）

流程：本机 PostgreSQL 导出 audio_ok 活跃台 → build-all-packs.py 切包
     → catalog.json / packages 原子发布到 /var/www/radiolist/

安全闸门：新导出台数与上一版偏差 > 15% 时中止，不发布（防 DB 异常清空商店）。
只读库（单条 SELECT），不写库；发布只动 /var/www/radiolist 下两个目标。

部署位置：
  /var/www/radiolist/build/rw_daily_rebuild.py   （本文件）
  /var/www/radiolist/build/scripts/build-all-packs.py
  /var/www/radiolist/build/scripts/tile-rules.json
  /var/www/radiolist/build/shop/packs.json       （构建基线，每轮重写）
  /var/www/radiolist/build/shop/master/rw-full.json（每轮重生）

cron：10 5 * * * （04:00 质量分/响度、04:15-04:20 播放单跑完之后的空闲窗）
"""
import datetime
import json
import os
import shutil
import subprocess
import sys

BUILD = '/var/www/radiolist/build'
LIVE = '/var/www/radiolist'
MASTER = os.path.join(BUILD, 'shop/master/rw-full.json')
CATALOG_SRC = os.path.join(BUILD, 'shop/catalog.json')
PACKAGES_SRC = os.path.join(BUILD, 'shop/packages')
CATALOG_DST = os.path.join(LIVE, 'catalog.json')
PACKAGES_DST = os.path.join(LIVE, 'packages')
BUILD_SCRIPT = os.path.join(BUILD, 'scripts/build-all-packs.py')
BACKEND_DB = '/home/ubuntu/radio/backend'  # db_config 在此（默认密码可用）
MAX_DEVIATION = 0.15  # 台数偏差闸门

# 与 export-master.py / build-all-packs.py 完全同口径的字段集
SELECT_COLS = (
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


def log(msg):
    print('[%s] %s' % (datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S'), msg), flush=True)


def export_master():
    sys.path.insert(0, BACKEND_DB)
    from db_config import get_conn  # noqa: E402
    conn = get_conn()
    cur = conn.cursor()
    cur.execute('SELECT %s FROM stations WHERE is_active=TRUE AND audio_ok=TRUE' % SELECT_COLS)
    rows = [r[0] for r in cur.fetchall()]
    conn.close()
    if not rows:
        raise RuntimeError('导出为空，拒绝继续')
    return {
        'source': 'RadioWorkshop master pool (server-local export)',
        'exported_at': datetime.datetime.now().isoformat(timespec='seconds'),
        'count': len(rows),
        'stations': rows,
    }


def sync_static_packs():
    """把线上已有的包文件补齐到构建目录（仅补缺，不覆盖）。

    build-all-packs.py 会保留 5 个手工电台包 + 2 个字幕包，并从 <build>/shop/packages/
    读它们的内容来统计台数与无损数。若构建目录缺这些文件，count 会被算成 0
    （2026-12-07 首轮重建的真实事故）。这里以线上目录为权威底稿做增量补齐。
    """
    os.makedirs(PACKAGES_SRC, exist_ok=True)
    if not os.path.isdir(PACKAGES_DST):
        log('线上 packages 不存在，跳过静态包补齐')
        return 0
    n = 0
    for fn in os.listdir(PACKAGES_DST):
        dst = os.path.join(PACKAGES_SRC, fn)
        if not os.path.exists(dst):
            shutil.copyfile(os.path.join(PACKAGES_DST, fn), dst)
            n += 1
    log('静态包补齐：从线上补入 %d 个文件' % n)
    return n


def heal_packs_meta():
    """从线上已发布的 catalog 回填「不可再生」的包元数据。

    字幕/激活码包（kind=license）的授权时长 license_hours 只存在于 catalog 里，
    build 依赖 packs.json 携带该值；一旦被写成 None，后续每轮都会算成 0 台且无法自愈。
    这里以线上 catalog 为权威底稿回填，保证多轮重建幂等。
    """
    packs_json = os.path.join(BUILD, 'shop/packs.json')
    if not (os.path.exists(packs_json) and os.path.exists(CATALOG_DST)):
        return
    try:
        with open(CATALOG_DST, 'r', encoding='utf-8') as f:
            live = json.load(f)
        live_map = {p['id']: p for p in (live.get('packs') or [])}
        with open(packs_json, 'r', encoding='utf-8') as f:
            pk = json.load(f)
    except Exception as e:
        log('回填跳过（读取失败：%s）' % e)
        return

    fixed = []
    for p in pk.get('packs') or []:
        src = live_map.get(p.get('id'))
        if not src:
            continue
        if p.get('kind') in ('license', 'license_code') and not p.get('license_hours'):
            v = src.get('license_hours')
            if v:
                p['license_hours'] = v
                fixed.append('%s→%sh' % (p['id'], v))
        if p.get('kind') in ('subtitle', 'license', 'license_code') and p.get('price_cny') in (None, ''):
            if src.get('price_cny') is not None:
                p['price_cny'] = src['price_cny']
    if fixed:
        with open(packs_json, 'w', encoding='utf-8') as f:
            json.dump(pk, f, ensure_ascii=False, indent=2)
    log('元数据回填：%s' % (', '.join(fixed) if fixed else '无需回填'))


def sanity_gate(new_count):
    """新台数 vs 上一版 master：偏差超阈值则中止。"""
    if not os.path.exists(MASTER):
        log('无历史 master，跳过偏差闸门')
        return
    try:
        with open(MASTER, 'r', encoding='utf-8') as f:
            old = json.load(f)
        old_n = int(old.get('count') or 0)
    except Exception as e:  # 历史文件损坏不应阻塞
        log('读取历史 master 失败（%s），跳过闸门' % e)
        return
    if old_n <= 0:
        return
    dev = abs(new_count - old_n) / old_n
    if dev > MAX_DEVIATION:
        raise RuntimeError('台数偏差 %.1f%% 超过闸门 %.0f%%（旧 %d → 新 %d），中止发布'
                           % (dev * 100, MAX_DEVIATION * 100, old_n, new_count))
    log('偏差闸门通过：旧 %d → 新 %d（%.2f%%）' % (old_n, new_count, dev * 100))


def main():
    log('===== RW 商店每日重建开始 =====')
    data = export_master()
    log('导出完成：%d 台' % data['count'])
    sanity_gate(data['count'])

    os.makedirs(os.path.dirname(MASTER), exist_ok=True)
    tmp = MASTER + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False)
    os.replace(tmp, MASTER)

    sync_static_packs()  # 必须早于 build：静态包台数靠这些文件统计
    heal_packs_meta()    # 必须早于 build：license 包授权时长从线上 catalog 回填

    log('运行 build-all-packs.py ...')
    r = subprocess.run([sys.executable or 'python3', BUILD_SCRIPT],
                       capture_output=True, text=True, timeout=1800)
    sys.stdout.write(r.stdout)
    if r.returncode != 0:
        sys.stderr.write(r.stderr)
        raise RuntimeError('build-all-packs.py 失败 rc=%d' % r.returncode)

    if not os.path.exists(CATALOG_SRC):
        raise RuntimeError('catalog.json 未生成')
    with open(CATALOG_SRC, 'r', encoding='utf-8') as f:
        cat = json.load(f)
    if not cat.get('packs') or not cat.get('stats'):
        raise RuntimeError('catalog.json 缺少 packs/stats，拒绝发布')

    # 闸门 2：手工静态包（非 tile-/country- 生成）不得台数为 0，否则售价与展示都会错
    STATIC_PREFIX = ('tile-', 'country-', 'all-stations', 'top-5000')
    broken = [p['id'] for p in cat['packs']
              if p.get('kind') not in ('subtitle', 'license', 'license_code')
              and not str(p['id']).startswith(STATIC_PREFIX)
              and not p.get('count')]
    if broken:
        raise RuntimeError('静态包台数为 0（构建目录缺源文件？）：%s，拒绝发布' % ', '.join(broken))
    log('闸门 2 通过：静态包台数正常')

    # 发布 catalog（原子替换）
    tmp = CATALOG_DST + '.tmp'
    shutil.copyfile(CATALOG_SRC, tmp)
    os.replace(tmp, CATALOG_DST)
    log('catalog.json 已发布（stats=%s）' % cat['stats'])

    # 发布 packages（只增量覆盖，不删除线上已有文件）
    os.makedirs(PACKAGES_DST, exist_ok=True)
    n = 0
    for fn in os.listdir(PACKAGES_SRC):
        shutil.copyfile(os.path.join(PACKAGES_SRC, fn), os.path.join(PACKAGES_DST, fn))
        n += 1
    log('packages 已发布：%d 个文件' % n)
    log('===== 重建完成 =====')


if __name__ == '__main__':
    try:
        main()
    except Exception as e:
        log('❌ 失败：%s' % e)
        sys.exit(1)