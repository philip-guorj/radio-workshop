#!/usr/bin/env python3
"""
RadioWorkshop · 全量包构建器（探索页磁贴 + 国家）

从离线 master 池（shop/master/rw-full.json，寰宇听风库只读导出）按
scripts/tile-rules.json 固化的服务端口径切出：
  · 67 个探索页磁贴包（场景/音乐/内容/语言/洲）
  · 104 个国家包（audio_ok 台数 ≥ 20）
  · 104 个国家包所含台之外的「小国合集」包（<20 台的国家，统一打包）
定价（2026-12-08 用户定稿：电台包底价 1 元，向上靠档）：
  全库 ¥99 / >2000 台 ¥10 / 500–2000 台 ¥5 / <500 台 ¥1。
  字幕/激活码包独立定价，不按台数。
每包标注 lossless_count（无损）与 normal_count（普通）；
分类包（磁贴+国家）上限 2000 台，另出 1 个全库包 + 1 个 5000 台精选包。

产出（与现有 build-packs.py 同格式）：
  shop/packages/<id>.m3u8 + <id>.json
  shop/packs.json（配置源）→ catalog.json（商店读）

隔离：纯本地文件处理，不连 br-api、不写库；产物是离线文件，用户手动导入。
"""
import argparse
import datetime
import json
import os
import re
from collections import Counter

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RULES = os.path.join(BASE, 'scripts/tile-rules.json')
MASTER = os.path.join(BASE, 'shop/master/rw-full.json')
PACKS = os.path.join(BASE, 'shop/packs.json')
CATALOG = os.path.join(BASE, 'shop/catalog.json')
OUTDIR = os.path.join(BASE, 'shop/packages')

# 台数分档定价（用户 2026-12-08 定稿：底价 1 元 + 向上靠档）
#   <500 台 ¥1 / 500-2000 台 ¥5（向上靠 2000 锚点）/ 2000-5000 台 ¥10（向上靠 5000 锚点）
#   >5000 台 ¥99（全库）
# 边界：500 归 1 元档、2000 归 5 元档、5000 归 10 元档、全库 46992 归 99。
def price_for(n):
    if n > 5000: return 99
    if n > 2000: return 10
    if n > 500: return 5
    return 1


# 无损判定：与寰宇听风 _LOSSLESS_COND / quality_tier 同源
# 排除视频流；bitrate>=320 或 codec ∈ {FLAC, ALAC, WAV}
def is_lossless(s):
    codec = str(s.get('codec') or '').upper()
    if re.search(r'H\.?264|H264|AVC|FLV|WEBM|VP9|AV1|MP4|WMA|3GP', codec): return False
    return int(s.get('bitrate') or 0) >= 320 or bool(re.search(r'FLAC|ALAC|WAV', codec))


def quality_counts(rows):
    lossless = sum(1 for s in rows if is_lossless(s))
    return {'count': len(rows), 'lossless_count': lossless, 'normal_count': len(rows) - lossless}

COUNTRY_ZH = {
    'US': '美国', 'DE': '德国', 'FR': '法国', 'RU': '俄罗斯', 'CN': '中国', 'GB': '英国',
    'GR': '希腊', 'BR': '巴西', 'IT': '意大利', 'AU': '澳大利亚', 'MX': '墨西哥', 'CA': '加拿大',
    'ES': '西班牙', 'NL': '荷兰', 'PL': '波兰', 'AR': '阿根廷', 'RO': '罗马尼亚', 'IN': '印度',
    'PH': '菲律宾', 'JP': '日本', 'KR': '韩国', 'ID': '印度尼西亚', 'TR': '土耳其', 'SE': '瑞典',
    'NO': '挪威', 'DK': '丹麦', 'FI': '芬兰', 'CH': '瑞士', 'AT': '奥地利', 'BE': '比利时',
    'PT': '葡萄牙', 'CZ': '捷克', 'HU': '匈牙利', 'UA': '乌克兰', 'ZA': '南非', 'NZ': '新西兰',
    'SG': '新加坡', 'MY': '马来西亚', 'TH': '泰国', 'VN': '越南', 'HK': '中国香港',
    'TW': '中国台湾', 'MO': '中国澳门', 'IE': '爱尔兰', 'IL': '以色列', 'AE': '阿联酋',
    'SA': '沙特', 'EG': '埃及', 'NG': '尼日利亚', 'KE': '肯尼亚', 'CL': '智利', 'CO': '哥伦比亚',
    'PE': '秘鲁', 'VE': '委内瑞拉', 'UY': '乌拉圭', 'CR': '哥斯达黎加', 'PA': '巴拿马',
    'GT': '危地马拉', 'CU': '古巴', 'DO': '多米尼加', 'JM': '牙买加', 'LT': '立陶宛',
    'LV': '拉脱维亚', 'EE': '爱沙尼亚', 'SK': '斯洛伐克', 'SI': '斯洛文尼亚', 'HR': '克罗地亚',
    'RS': '塞尔维亚', 'BG': '保加利亚', 'BA': '波黑', 'MK': '北马其顿', 'AL': '阿尔巴尼亚',
    'IS': '冰岛', 'LU': '卢森堡', 'MT': '马耳他', 'CY': '塞浦路斯', 'GE': '格鲁吉亚',
    'AM': '亚美尼亚', 'AZ': '阿塞拜疆', 'KZ': '哈萨克斯坦', 'UZ': '乌兹别克斯坦',
    'PK': '巴基斯坦', 'BD': '孟加拉国', 'LK': '斯里兰卡', 'NP': '尼泊尔', 'KH': '柬埔寨',
    'MM': '缅甸', 'LA': '老挝', 'MN': '蒙古', 'IQ': '伊拉克', 'IR': '伊朗', 'SY': '叙利亚',
    'JO': '约旦', 'LB': '黎巴嫩', 'QA': '卡塔尔', 'KW': '科威特', 'BH': '巴林', 'OM': '阿曼',
    'YE': '也门', 'AF': '阿富汗', 'TJ': '塔吉克斯坦', 'TM': '土库曼斯坦', 'KG': '吉尔吉斯斯坦',
}

LANG_CODE = {
    'chinese': 'zh', 'english': 'en', 'japanese': 'ja', 'korean': 'ko', 'french': 'fr',
    'german': 'de', 'spanish': 'es', 'portuguese': 'pt', 'italian': 'it', 'russian': 'ru',
    'arabic': 'ar', 'persian': 'fa', 'vietnamese': 'vi', 'thai': 'th',
}

# 原有 7 个包的一级分组（重建后仍可被商店筛选器定位）
KEEP_GROUPS = {
    'free-experience': 'featured',
    'news-talk': 'catContent',
    'classical-jazz': 'catMusic',
    'pop-rock': 'catMusic',
    'chinese-mandarin': 'catLanguage',
    'sub-demo-free': 'subtitle',
    'sub-news-daily': 'subtitle',
}


def keep_group(p):
    return KEEP_GROUPS.get(p['id'], 'subtitle' if p.get('kind') in ('subtitle', 'license') else 'featured')


def load_json(p):
    with open(p, encoding='utf-8') as f: return json.load(f)


def tags_of(s): return str(s.get('tags') or '')


def match_cat(s, cat, rules):
    """复刻服务端 /explore category 筛选口径"""
    tags = tags_of(s).lower()
    if cat == 'lossless':
        codec = str(s.get('codec') or '').upper()
        if re.search(r'H\.?264|H264|AVC|FLV|WEBM|VP9|AV1|MP4|WMA|3GP', codec): return False
        return int(s.get('bitrate') or 0) >= 320 or bool(re.search(r'FLAC|ALAC|WAV', codec))
    pats = rules['cat_patterns'].get(cat)
    if not pats: return tags.find(cat) >= 0
    wb = cat in rules['scene_wb']
    hit = False
    for p in pats:
        if wb:
            if re.search(r'\b' + re.escape(p) + r'\b', tags): hit = True; break
        elif p in tags:
            hit = True; break
    if not hit: return False
    excl = rules['cat_exclude'].get(cat) or []
    if any(w in tags for w in excl): return False
    if cat == 'kids':
        name = str(s.get('name') or '').lower()
        for w in rules['kids_exclude']:
            w = w.lower()
            if w in name or w in tags: return False
    return True


def match_lang(s, lang):
    lc = LANG_CODE.get(lang)
    codes = str(s.get('languagecodes') or '').lower()
    name = str(s.get('language') or '').lower()
    if lc: return codes == lc or codes.startswith(lc + ',') or lc in name
    return lang in codes or lang in name


def match_cont(s, cont, rules):
    return str(s.get('countrycode') or '').upper() in rules['continent_countries'].get(cont, [])


def _attr_val(v):
    """属性值转义：双引号会提前闭合属性，换行会截断 EXTINF 行。"""
    return str(v).replace('"', "'").replace('\r', ' ').replace('\n', ' ').strip()


# 上游库里「没有值」常写成这些字符串（不是 None），直接输出会出现 tvg-logo="null"
_JUNK = {'', 'null', 'none', 'undefined', 'false', 'nan'}


def _clean_attr(v):
    """返回可写入的字符串，或 None 表示该字段应跳过。"""
    if v is None or v is False or v == 0:
        return None
    s = _attr_val(v)
    return None if s.lower() in _JUNK else s


def _fix_url(u):
    """上游有 `http:host/path`（少两个斜杠）的笔误，包内写成规范地址。"""
    s = str(u or '').strip()
    m = re.match(r'^(https?):/*', s, re.I)
    return (m.group(1).lower() + '://' + s[m.end():]) if m else s


def _station_name(s):
    """台名为空/占位值时用主机名兜底，别在包里写「未命名」。"""
    name = str(s.get('name') or '').replace('\r', ' ').replace('\n', ' ').strip()
    if name and name.lower() not in _JUNK and name != '未命名':
        return name
    m = re.match(r'^https?://([^/:]+)', _fix_url(s.get('url')), re.I)
    return m.group(1) if m else '未命名'


# 标准 IPTV 扩展属性（VLC / Kodi / IPTVnator 通用）→ 本库字段名。
# tvg-country / tvg-language / tvg-logo 是通名，第三方播放器只认这三个；
# 其余为本库扩展属性（播放器忽略，App 解析器读取后落进本地表）。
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
    """标准 IPTV 写法：扩展属性在逗号前，逗号后是纯台名。

    旧写法是 `#EXTINF:0,台名 countrycode="DE" ...`（属性在逗号后）：
      - 第三方播放器不认，会把整串属性当台名显示；
      - 台名里的逗号必须替换成全角「，」才能不被截断，属信息损失。
    现在解析器已支持逗号前属性 + 台名自带逗号，两处都能恢复原样。
    """
    out = ['#EXTM3U', '# PACK: ' + pack['title']]
    for s in stations:
        name = _station_name(s)
        attrs = []
        for key, src in IPTV_ATTR:
            v = _clean_attr(s.get(src))
            if v is None:
                continue
            attrs.append('%s="%s"' % (key, v))
        head = (' ' + ' '.join(attrs)) if attrs else ''
        out.append('#EXTINF:-1%s,%s' % (head, name))
        out.append(_fix_url(s.get('url')))
    return '\n'.join(out) + '\n'


def to_json(pack, stations):
    rows = []
    for s in stations:
        row = dict(s)
        row['station_uuid'] = pack['_uuid'](s) if pack.get('_uuid') else s.get('url')
        rows.append(row)
    q = quality_counts(rows)
    return json.dumps({'source': 'radioworkshop-pack/' + pack['id'], 'pack': pack['id'],
                       'title': pack['title'], 'count': len(rows),
                       'lossless_count': q['lossless_count'], 'normal_count': q['normal_count'],
                       'stations': rows}, ensure_ascii=False, indent=2)


def norm_url(u): return str(u or '').strip().replace(' ', '').lower()


def uuid_of(s):
    # 与 App StationStore.uuidOf 同口径（FNV-1a，去 . - _ 空格）
    def norm(u): return str(u or '').strip().replace('.', '').replace(' ', '').replace('-', '').replace('_', '').lower().replace('https://', '').replace('http://', '')
    src = norm(s.get('url')) + '|' + str(s.get('name') or '').strip().lower().replace('.', '').replace(' ', '').replace('-', '').replace('_', '')
    h = 0x811c9dc5
    for ch in src:
        h ^= ord(ch)
        h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + ((h << 24) & 0xffffffff))) & 0xffffffff
    return 'rw-' + format(h, 'x') + '-' + format(len(norm(s.get('url'))), 'x')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--min-country', type=int, default=20)
    ap.add_argument('--limit-pack', type=int, default=2000, help='分类包台数上限，0=不限（默认 2000）')
    args = ap.parse_args()

    rules = load_json(RULES)
    master = load_json(MASTER)
    stations = master['stations']
    print('master:', len(stations), '台')

    groups = {}
    for t in rules['tiles']:
        if t['type'] == 'category':
            sel = [s for s in stations if match_cat(s, t['value'], rules)]
        elif t['type'] == 'language':
            sel = [s for s in stations if match_lang(s, t['value'])]
        else:
            sel = [s for s in stations if match_cont(s, t['value'], rules)]
        sel.sort(key=lambda s: (int(s.get('clickcount') or 0), float(s.get('quality_score') or 0)), reverse=True)
        if args.limit_pack: sel = sel[:args.limit_pack]
        pid = 'tile-' + t['value']
        groups[pid] = {
            'id': pid, 'title': t['zh'] + '电台包', 'title_en': t['en'] + ' Stations',
            'type': 'paid', 'kind': 'stations', 'group': t['group'],
            'category': t['zh'], 'category_en': t['en'],
            'desc': '探索页「%s」磁贴同口径筛选，按热度与质量排序；下载后导入电台工坊 App 即可收听。' % t['zh'],
            'desc_en': 'Same filter as the "%s" tile in Explore, sorted by popularity and quality. Import into RadioWorkshop.' % t['en'],
            'stations': sel,
        }

    # 国家包
    by_cc = {}
    for s in stations:
        cc = str(s.get('countrycode') or '').upper()
        if cc and cc != 'XX': by_cc.setdefault(cc, []).append(s)
    small = []
    for cc, rows in sorted(by_cc.items(), key=lambda x: -len(x[1])):
        if len(rows) < args.min_country:
            small.extend(rows); continue
        rows.sort(key=lambda s: (int(s.get('clickcount') or 0), float(s.get('quality_score') or 0)), reverse=True)
        if args.limit_pack: rows = rows[:args.limit_pack]
        zh = COUNTRY_ZH.get(cc, rows[0].get('country') or cc)
        en = rows[0].get('country') or cc
        pid = 'country-' + cc.lower()
        groups[pid] = {
            'id': pid, 'title': zh + '电台包', 'title_en': en + ' Stations',
            'type': 'paid', 'kind': 'stations', 'group': 'catCountry', 'country_code': cc,
            'category': zh, 'category_en': en,
            'desc': '%s（%s）可出声电台，按热度与质量排序。' % (zh, cc),
            'desc_en': 'Audio-verified stations from %s (%s), sorted by popularity and quality.' % (en, cc),
            'stations': rows,
        }
    if small:
        small.sort(key=lambda s: (int(s.get('clickcount') or 0), float(s.get('quality_score') or 0)), reverse=True)
        groups['country-other'] = {
            'id': 'country-other', 'title': '小众国家合集包', 'title_en': 'Other Countries Pack',
            'type': 'paid', 'kind': 'stations', 'group': 'catCountry',
            'category': '其他地区', 'category_en': 'Other Regions',
            'desc': '台数不足 %d 的国家/地区电台合并包，一次收齐小众语种与地区。' % args.min_country,
            'desc_en': 'Stations from countries/regions with fewer than %d stations, bundled together.' % args.min_country,
            'stations': small,
        }

    # 全库包 + 5000 台精选包（用户定档：全库 ¥99 / 5000 台 ¥10）
    ranked = sorted(stations, key=lambda s: (int(s.get('clickcount') or 0),
                                             float(s.get('quality_score') or 0)), reverse=True)
    groups['all-stations'] = {
        'id': 'all-stations', 'title': '全球全库电台包', 'title_en': 'All Stations Pack',
        'type': 'paid', 'kind': 'stations', 'group': 'featured',
        'category': '全库', 'category_en': 'All',
        'desc': '寰宇听风全库可出声电台，一次收齐；按热度与质量排序。',
        'desc_en': 'Every audio-verified station in the library, sorted by popularity and quality.',
        'stations': ranked,
    }
    groups['top-5000'] = {
        'id': 'top-5000', 'title': '精选 5000 台包', 'title_en': 'Top 5000 Stations',
        'type': 'paid', 'kind': 'stations', 'group': 'featured',
        'category': '全库', 'category_en': 'All',
        'desc': '全库按热度与质量排序的前 5000 台，性价比之选。',
        'desc_en': 'Top 5000 stations by popularity and quality — best value.',
        'stations': ranked[:5000],
    }

    # 保留原有 5 个电台包 + 2 个字幕包（从 packs.json 读取）
    old = load_json(PACKS)
    keep = [p for p in old['packs'] if p.get('kind') in ('subtitle', 'license') or p['id'] in
            ('free-experience', 'news-talk', 'classical-jazz', 'pop-rock', 'chinese-mandarin')]

    os.makedirs(OUTDIR, exist_ok=True)
    catalog_packs = []
    for p in keep:
        pcount = p.get('count', 0)
        if not pcount and p.get('kind') != 'subtitle':
            try:
                with open(os.path.join(OUTDIR, p['id'] + '.json'), encoding='utf-8') as f:
                    pcount = len(json.load(f).get('stations') or [])
            except Exception:
                pcount = 0
        if p.get('kind') == 'subtitle':
            try:
                with open(os.path.join(OUTDIR, p['id'] + '.json'), encoding='utf-8') as f:
                    pcount = len(json.load(f).get('cues') or [])
            except Exception:
                pcount = 0
        # 字幕激活码商品：不发布包文件，count 用授权时长占位（catalog 里前端按 license_hours 显示）
        if p.get('kind') == 'license':
            pcount = p.get('license_hours', 0)
        # 原有电台包：从包文件读台，统计无损/普通；价格按新价目表重算
        qcount = {'lossless_count': 0, 'normal_count': 0}
        if p.get('kind') != 'subtitle':
            try:
                with open(os.path.join(OUTDIR, p['id'] + '.json'), encoding='utf-8') as f:
                    srows = json.load(f).get('stations') or []
                qcount = quality_counts(srows)
                # 这些包是 build-packs.py 早期生成的，m3u8 还是「属性在逗号后」的老写法
                # （第三方播放器不认）。这里用同一条 to_m3u8 重写，格式全站统一。
                if srows:
                    with open(os.path.join(OUTDIR, p['id'] + '.m3u8'), 'w', encoding='utf-8') as f:
                        f.write(to_m3u8(p, srows))
            except Exception as e:
                print('  warning: %s 包文件读取/重写失败: %s' % (p['id'], e))
        new_price = (p.get('price_cny', 0) if p.get('kind') in ('subtitle', 'license')
                     else price_for(pcount))
        # 授权时长：catalog 用 license_hours 展示（count 是占位）。缺 license_hours 时
        # 回退 license_days×24，避免历史上被剥成 None 后写入 0 台（2026-12-07 事故）。
        lh = p.get('license_hours')
        if lh in (None, '', 0) and p.get('license_days'):
            lh = int(p['license_days']) * 24
        catalog_packs.append({
            'id': p['id'], 'title': p['title'], 'title_en': p.get('title_en', p['title']),
            'type': p.get('type'), 'kind': p.get('kind', 'stations'), 'group': keep_group(p),
            'category': p.get('category'), 'category_en': p.get('category_en', p.get('category')),
            'price_cny': new_price, 'desc': p.get('desc', ''),
            'desc_en': p.get('desc_en', p.get('desc', '')),
            **qcount, 'count': pcount,
            'license_type': p.get('license_type'), 'license_hours': lh,
            'commercial_sensitivity': p.get('commercial_sensitivity', 'normal'),
            'files': ['packages/%s.m3u8' % p['id'], 'packages/%s.json' % p['id']]
            if p.get('kind') not in ('subtitle', 'license')
            else ([] if p.get('kind') == 'license' else ['packages/%s.json' % p['id']]),
        })

    for pid, g in groups.items():
        rows = g.pop('stations')
        if not rows: continue
        g['price_cny'] = price_for(len(rows))
        g.update(quality_counts(rows))
        g['commercial_sensitivity'] = 'normal'
        g['_uuid'] = uuid_of
        with open(os.path.join(OUTDIR, pid + '.m3u8'), 'w', encoding='utf-8') as f: f.write(to_m3u8(g, rows))
        with open(os.path.join(OUTDIR, pid + '.json'), 'w', encoding='utf-8') as f: f.write(to_json(g, rows))
        g.pop('_uuid')
        catalog_packs.append({k: v for k, v in g.items() if k != 'commercial_sensitivity' or True})

    # ── 价格修正（2026-12-08 用户定稿：电台包底价 1 元）──
    # ① 免费包（type=free）保持 ¥0；② 其余一律至少 ¥1。
    for p in catalog_packs:
        if p.get('type') == 'free':
            p['price_cny'] = 0
            continue
        if p['price_cny'] < 1:
            p['price_cny'] = 1

    # 写 packs.json（保留原结构 + 新增 pack 条目，去掉 count/files 由 catalog 承担）
    packs_out = []
    for p in catalog_packs:
        packs_out.append({k: v for k, v in p.items() if k not in ('count', 'files')})
    with open(PACKS, 'w', encoding='utf-8') as f:
        json.dump({'shop': old['shop'], 'master': 'shop/master/rw-full.json', 'packs': packs_out}, f, ensure_ascii=False, indent=2)

    # ── 动态统计（商店首屏数字锚点 hero stats 用）──
    # 口径：master 全池（audio_ok=TRUE AND is_active=TRUE 的导出快照）
    #   stations  = 池内总台数
    #   countries = 去重 countrycode（排除空与 XX）
    #   lossless  = is_lossless() 同口径（≥320k 或 FLAC/ALAC/WAV，排除视频编码）
    #   languages = 去重语言代码（languagecodes 逗号拆分）
    _codes, _ccs, _lossless = set(), set(), 0
    for s in stations:
        cc = str(s.get('countrycode') or '').upper()
        if cc and cc != 'XX':
            _ccs.add(cc)
        for c in str(s.get('languagecodes') or '').split(','):
            c = c.strip()
            if c:
                _codes.add(c)
        if is_lossless(s):
            _lossless += 1
    stats = {
        'snapshot': datetime.date.today().isoformat(),
        'stations': len(stations),
        'countries': len(_ccs),
        'lossless': _lossless,
        'languages': len(_codes),
    }
    print('stats:', stats)

    with open(CATALOG, 'w', encoding='utf-8') as f:
        json.dump({'shop': old['shop'], 'stats': stats, 'packs': catalog_packs}, f, ensure_ascii=False, indent=2)
    print('✅ 生成 %d 个包（磁贴 %d + 国家 %d + 全库/精选 2 + 原有 %d）' %
          (len(catalog_packs),
           sum(1 for g in groups.values() if g.get('group') not in ('catCountry', 'featured')),
           sum(1 for g in groups.values() if g.get('group') == 'catCountry'), len(keep)))
    empty = [pid for pid, g in groups.items() if not g.get('count')]
    if empty: print('  空包（已跳过）:', empty[:10])


if __name__ == '__main__':
    main()
