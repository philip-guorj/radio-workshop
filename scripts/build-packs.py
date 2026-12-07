#!/usr/bin/env python3
"""
RadioWorkshop · 类型包构建器

从「master 池 JSON」（寰宇听风离线导出或任意同构 JSON）按 packs.json 的
select 规则切分出各类型包，生成 App 可直接导入的 .m3u8 + .json。

用法：
  /usr/bin/python3 scripts/build-packs.py                 # 用 shop/packs.json + shop/master/rw-200.json
  /usr/bin/python3 scripts/build-packs.py --packs shop/packs.json --master shop/master/rw-200.json

隔离声明：本脚本只读本地 JSON 文件，不连任何数据库 / 后端。
master 池是离线导出的文件（寰宇听风库筛选导出的结果），导入 App 是用户手动动作。
"""
import argparse
import json
import os
import re
import sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load_master(path):
    with open(path, encoding='utf-8') as f:
        d = json.load(f)
    if isinstance(d, list):
        return d
    if isinstance(d, dict):
        for k in ('stations', 'data', 'rows'):
            if isinstance(d.get(k), list):
                return d[k]
    raise SystemExit('master 池结构无法识别（需 list 或含 stations/data/rows 的 dict）')


def station_tags(s):
    t = s.get('tags') or s.get('tag') or ''
    if isinstance(t, list):
        return [x.lower().strip() for x in t if str(x).strip()]
    return [x.lower().strip() for x in str(t).split(',') if x.strip()]


def station_has_any_tag(s, any_tag):
    return any(any_tag[i].lower().strip() in station_tags(s) for i in range(len(any_tag)))


def select_stations(stations, sel, limit):
    any_tag = sel.get('any_tag') or []
    lang = sel.get('lang')
    out = []
    for s in stations:
        if not (s.get('url') or s.get('url_resolved')):
            continue
        if any_tag and not station_has_any_tag(s, any_tag):
            continue
        if lang:
            s_lang = str(s.get('language') or s.get('languagecodes') or '').lower()
            if lang.lower() not in s_lang:
                continue
        out.append(s)
    # 质量优先排序（quality_score 高在前；缺省 0）
    out.sort(key=lambda s: float(s.get('quality_score') or 0), reverse=True)
    return out[:limit] if limit else out


def station_url(s):
    return (s.get('url_resolved') or s.get('url') or '').strip()


def _attr_val(v):
    """属性值转义：双引号会提前闭合属性，换行会截断 EXTINF 行。"""
    return str(v).replace('"', "'").replace('\r', ' ').replace('\n', ' ').strip()


# 上游库里「没有值」常写成这些字符串（不是 None）
_JUNK = {'', 'null', 'none', 'undefined', 'false', 'nan'}


def _clean_attr(v):
    if v is None or v is False or v == 0:
        return None
    s = _attr_val(v)
    return None if s.lower() in _JUNK else s


def _fix_url(u):
    """上游有 `http:host/path`（少两个斜杠）的笔误，包内写成规范地址。"""
    s = str(u or '').strip()
    m = re.match(r'^(https?):/*', s, re.I)
    return (m.group(1).lower() + '://' + s[m.end():]) if m else s


# 标准 IPTV 扩展属性（VLC / Kodi 通用）→ 本库字段名
IPTV_ATTR = [
    ('tvg-country', 'countrycode'),
    ('tvg-language', 'language'),
    ('tvg-logo', 'favicon'),
    ('country', 'country'),
    ('codec', 'codec'),
    ('bitrate', 'bitrate'),
    ('hls', 'hls'),
    ('stream_type', 'stream_type'),
    ('tags', 'tags'),
    ('homepage', 'homepage'),
]


def to_m3u8(pack, stations):
    """标准 IPTV 写法：属性在逗号前，逗号后是纯台名（App 解析器与 VLC 都能读）。"""
    lines = ['#EXTM3U',
             '# ' + pack['title'],
             '# 电台工坊类型包 · 台目来自电台自身公开端点（非托管）']
    for s in stations:
        name = str(s.get('name') or station_url(s).split('/')[-1] or '未命名')
        name = name.replace('\r', ' ').replace('\n', ' ').strip()
        if name.lower() in _JUNK or name == '未命名':
            m = re.match(r'^https?://([^/:]+)', _fix_url(station_url(s)), re.I)
            name = m.group(1) if m else '未命名'
        attrs = []
        for key, src in IPTV_ATTR:
            v = _clean_attr(s.get(src))
            if v is not None:
                attrs.append('%s="%s"' % (key, v))
        head = (' ' + ' '.join(attrs)) if attrs else ''
        lines.append('#EXTINF:-1%s,%s' % (head, name))
        lines.append(_fix_url(station_url(s)))
    return '\n'.join(lines) + '\n'


def to_import_json(pack, stations):
    rows = []
    for s in stations:
        row = {'name': s.get('name') or station_url(s).split('/')[-1] or '未命名',
               'url': station_url(s)}
        for k in ('country', 'countrycode', 'state', 'language', 'languagecodes',
                  'content_type', 'tags', 'stream_type', 'codec', 'bitrate',
                  'hls', 'delay_ms', 'quality_score', 'audio_ok', 'timezone',
                  'favicon', 'homepage'):
            if s.get(k) not in (None, ''):
                row[k] = s[k]
        rows.append(row)
    payload = {'source': 'radioworkshop-pack/%s' % pack['id'], 'pack': pack['id'],
               'title': pack['title'], 'count': len(rows), 'stations': rows}
    return json.dumps(payload, ensure_ascii=False, indent=2)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--packs', default=os.path.join(BASE, 'shop/packs.json'))
    ap.add_argument('--master', default=os.path.join(BASE, 'shop/master/rw-200.json'))
    ap.add_argument('--out', default=os.path.join(BASE, 'shop/packages'))
    args = ap.parse_args()

    with open(args.packs, encoding='utf-8') as f:
        pconf = json.load(f)
    # 支持每包指定独立 master（如华语包用 rw-zh.json），按路径缓存
    _master_cache = {}

    def master_for(p):
        m = p.get('master') or args.master
        if m not in _master_cache:
            _master_cache[m] = load_master(m)
        return _master_cache[m]

    master = load_master(args.master)
    os.makedirs(args.out, exist_ok=True)

    summary = []
    for p in pconf.get('packs', []):
        if p.get('kind') == 'subtitle':
            # 字幕包由 scripts/build-subpacks.py 单独生成，此处不碰其文件
            print('  %-18s subtitle  → 跳过（由 build-subpacks.py 生成）' % p['id'])
            continue
        sel = p.get('select') or {}
        picked = select_stations(master_for(p), sel, p.get('limit'))
        m3u_path = os.path.join(args.out, '%s.m3u8' % p['id'])
        js_path = os.path.join(args.out, '%s.json' % p['id'])
        with open(m3u_path, 'w', encoding='utf-8') as f:
            f.write(to_m3u8(p, picked))
        with open(js_path, 'w', encoding='utf-8') as f:
            f.write(to_import_json(p, picked))
        summary.append((p['id'], p.get('type'), p.get('title'), len(picked), p.get('price_cny', 0)))
        print('  %-18s %-5s %-4d 台  ¥%s  → %s / %s' %
              (p['id'], p.get('type'), len(picked), p.get('price_cny', 0),
               os.path.basename(m3u_path), os.path.basename(js_path)))
    # 写一个商店可读取的 catalog.json（含各包台数，供前端展示）
    catalog = {'shop': pconf.get('shop', {}), 'packs': []}
    for p in pconf.get('packs', []):
        kind = p.get('kind') or 'stations'
        if kind == 'subtitle':
            sub_file = os.path.join(args.out, '%s.json' % p['id'])
            n = 0
            try:
                with open(sub_file, encoding='utf-8') as f:
                    n = len(json.load(f).get('cues') or [])
            except (OSError, ValueError):
                print('  warning: 字幕包文件缺失或非法: %s' % sub_file)
            catalog['packs'].append({
                'id': p['id'], 'title': p['title'],
                'title_en': p.get('title_en', p['title']),
                'type': p.get('type'), 'kind': 'subtitle',
                'category': p.get('category'),
                'category_en': p.get('category_en', p.get('category')),
                'price_cny': p.get('price_cny', 0),
                'desc': p.get('desc', ''),
                'desc_en': p.get('desc_en', p.get('desc', '')),
                'count': n,
                'commercial_sensitivity': p.get('commercial_sensitivity', 'normal'),
                'files': ['packages/%s.json' % p['id']],
            })
            continue
        sel = p.get('select') or {}
        picked = select_stations(master_for(p), sel, p.get('limit'))
        catalog['packs'].append({
            'id': p['id'], 'title': p['title'],
            'title_en': p.get('title_en', p['title']),
            'type': p.get('type'), 'kind': 'stations',
            'category': p.get('category'),
            'category_en': p.get('category_en', p.get('category')),
            'price_cny': p.get('price_cny', 0),
            'desc': p.get('desc', ''),
            'desc_en': p.get('desc_en', p.get('desc', '')),
            'count': len(picked),
            'commercial_sensitivity': p.get('commercial_sensitivity', 'normal'),
            'files': ['packages/%s.m3u8' % p['id'], 'packages/%s.json' % p['id']],
        })
    with open(os.path.join(BASE, 'shop/catalog.json'), 'w', encoding='utf-8') as f:
        json.dump(catalog, f, ensure_ascii=False, indent=2)
    print('\n  共 %d 个包，catalog.json 已生成' % len(catalog['packs']))


if __name__ == '__main__':
    main()
