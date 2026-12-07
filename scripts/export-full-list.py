#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
导出「全库电台列表」为可直接导入电台工坊 / 通用播放器的文件。

输入：shop/master/rw-full.json（寰宇听风离线导出，仅含服务器实测 audio_ok=1 的台）
输出：exports/radioworkshop-full-library.{m3u8,json,csv}

规则：
  - 按流地址去重（同 URL 保留 quality_score 最高的一条）
  - 排序：quality_score 降序 → 国家 → 台名
  - M3U8 用 `#EXTINF:0,台名`（逗号必须有，否则解析器取不到台名）
  - JSON 为 {meta, count, stations[]}，电台工坊「导入清单」可直接吃
  - CSV 只保留常用列，方便表格查看

用法：/usr/bin/python3 scripts/export-full-list.py
"""
import csv
import json
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'shop', 'master', 'rw-full.json')
OUT_DIR = os.path.join(ROOT, 'exports')

CSV_COLS = ['name', 'country', 'countrycode', 'language', 'codec', 'bitrate',
            'hls', 'quality_score', 'audio_ok', 'tags', 'homepage', 'url']


def clean(text):
    """压成单行，避免把 M3U/CSV 结构撑破。"""
    s = str(text if text is not None else '')
    s = re.sub(r'[\r\n\t]+', ' ', s)
    return re.sub(r'\s{2,}', ' ', s).strip()


def fix_name(n):
    """修掉上游导出的调试串（全库仅 1 条，如 AFNE_BLX_SC）。

    实测脏值：'"name": "\'undefined\' -> \'AFN 360 Benelux\'",'
    形态固定为 key: "旧值 -> '真名'"，只对此形态取值，其他台名原样返回。
    """
    m = re.match(r'^"?name"?\s*:\s*".*->\s*\'([^\']+)\'', n or '')
    return m.group(1).strip() if m else n


def main():
    if not os.path.exists(SRC):
        sys.exit('缺输入文件：%s' % SRC)
    data = json.load(open(SRC, encoding='utf-8'))
    raw = data.get('stations') or []
    exported_at = data.get('exported_at') or ''
    source = data.get('source') or ''

    # 去重：同流地址保留 quality_score 最高者
    best = {}
    for s in raw:
        url = clean(s.get('url_resolved') or s.get('url'))
        if not re.match(r'^https?://', url, re.I):
            continue
        s = dict(s)
        s['url'] = url
        s['name'] = fix_name(clean(s.get('name'))) or url.rsplit('/', 1)[-1] or '未命名'
        q = s.get('quality_score')
        q = float(q) if isinstance(q, (int, float)) else 0.0
        cur = best.get(url)
        if cur is None or q > cur[0]:
            best[url] = (q, s)

    rows = [v[1] for v in best.values()]
    rows.sort(key=lambda s: (-(float(s.get('quality_score') or 0)),
                             clean(s.get('countrycode')),
                             s['name'].lower()))

    os.makedirs(OUT_DIR, exist_ok=True)

    # ---- M3U8 ----
    # 用标准 IPTV 写法（属性在逗号前，VLC/Kodi/IPTV 客户端通用），
    # 这样一份 m3u8 就自带国家/语言/编码/码率/图标，不必非得用 21MB 的 json。
    # 字段映射（与 www/engine/m3u-parse.js 的 ATTR_ALIAS 对齐）：
    #   tvg-country→countrycode、tvg-language→language、tvg-logo→favicon；
    #   其余键（country/languagecodes/codec/bitrate/hls/state/tags/homepage）为非标准扩展，
    #   解析器会把任意 key="value" 原样收进记录，写库时全字段透传，因此同名即可直落库。
    # 注意：属性值可能出现逗号（tags="pop,top 40"、favicon URL 的 ops=new(),flood(…)），
    # 解析器已按引号状态切分，逗号必须保留原样，不可替换成分号（库内 tags 以逗号分隔）。
    def attr_esc(v):
        return str(v).replace('"', "'").replace('\n', ' ').strip()

    m3u_path = os.path.join(OUT_DIR, 'radioworkshop-full-library.m3u8')
    with open(m3u_path, 'w', encoding='utf-8', newline='\n') as f:
        f.write('#EXTM3U\n')
        f.write('# RadioWorkshop 全库电台列表 · %d 台 · 数据快照 %s\n'
                % (len(rows), exported_at))
        f.write('# 每台均在服务器端实测可出声；字段明细见同名 .json\n')
        f.write('# 标准 IPTV 扩展属性：tvg-country / tvg-language / tvg-logo\n')
        f.write('# 扩展字段：country / language / languagecodes / codec / bitrate / hls / state / tags / homepage\n')
        for s in rows:
            attrs = []
            cc = clean(s.get('countrycode'))
            if cc:
                attrs.append('tvg-country="%s"' % attr_esc(cc))
            country = clean(s.get('country'))
            if country:
                attrs.append('country="%s"' % attr_esc(country))
            lang = clean(s.get('language'))
            if lang:
                # tvg-language 只留首项，保证通用播放器显示一个确定值；
                # 多语言台的完整串另写非标准键 language —— 解析器按出现顺序覆盖，
                # 最终入库为完整串，langMatch 会切词逐项匹配，不再只剩第一个语言。
                attrs.append('tvg-language="%s"' % attr_esc(str(lang).split(',')[0]))
                if ',' in str(lang):
                    attrs.append('language="%s"' % attr_esc(lang))
            lc = clean(s.get('languagecodes'))
            if lc:
                attrs.append('languagecodes="%s"' % attr_esc(lc))
            codec = clean(s.get('codec'))
            if codec:
                attrs.append('codec="%s"' % attr_esc(codec))
            br = clean(s.get('bitrate'))
            if br and str(br) not in ('0', ''):
                attrs.append('bitrate="%s"' % attr_esc(br))
            if str(s.get('hls') or 0) in ('1', 'true', 'True'):
                attrs.append('hls="1"')
            state = clean(s.get('state'))
            if state:
                attrs.append('state="%s"' % attr_esc(state))
            tags = clean(s.get('tags')).strip(', ')
            if tags:
                attrs.append('tags="%s"' % attr_esc(tags))
            home = clean(s.get('homepage'))
            if home.startswith('http'):
                attrs.append('homepage="%s"' % attr_esc(home))
            fav = clean(s.get('favicon'))
            if fav and fav.startswith('http'):
                attrs.append('tvg-logo="%s"' % attr_esc(fav))
            head = (' ' + ' '.join(attrs)) if attrs else ''
            f.write('#EXTINF:-1%s,%s\n%s\n' % (head, s['name'], s['url']))

    # ---- JSON ----
    json_path = os.path.join(OUT_DIR, 'radioworkshop-full-library.json')
    payload = {
        'source': 'RadioWorkshop 全库电台列表',
        'upstream': source,
        'exported_at': exported_at,
        'generated_at': __import__('datetime').datetime.now().strftime('%Y-%m-%dT%H:%M:%S'),
        'count': len(rows),
        'dedupe': 'by stream url, keep highest quality_score',
        'stations': rows,
    }
    with open(json_path, 'w', encoding='utf-8') as f:
        json.dump(payload, f, ensure_ascii=False, separators=(',', ':'))

    # ---- CSV ----
    csv_path = os.path.join(OUT_DIR, 'radioworkshop-full-library.csv')
    with open(csv_path, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.DictWriter(f, fieldnames=CSV_COLS, extrasaction='ignore')
        w.writeheader()
        for s in rows:
            r = {k: clean(s.get(k)) for k in CSV_COLS}
            r['hls'] = '1' if str(s.get('hls')) in ('1', 'True', 'true') else '0'
            r['audio_ok'] = '1' if s.get('audio_ok') in (True, 1, '1') else '0'
            w.writerow(r)

    print('原始 %d 条 → 去重后 %d 条' % (len(raw), len(rows)))
    for p in (m3u_path, json_path, csv_path):
        print('%-58s %8.2f MB' % (os.path.basename(p), os.path.getsize(p) / 1048576))

    # 同步一份到 ~/Downloads，方便直接拖进 App 导入
    dl = os.path.expanduser('~/Downloads/radioworkshop-full-library')
    os.makedirs(dl, exist_ok=True)
    for p in (m3u_path, json_path, csv_path):
        shutil.copy2(p, os.path.join(dl, os.path.basename(p)))
    print('已复制到 %s' % dl)


if __name__ == '__main__':
    main()
