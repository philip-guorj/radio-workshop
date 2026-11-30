#!/usr/bin/env python3
"""
RadioWorkshop · 字幕包构建器

输入：转写结果 JSON（list 或 {cues:[...]}），每条至少含 station/start/end/orig。
输出：App 可导入的 rw-subtitle-1 字幕包（shop/packages/<id>.json）。

用法：
  /usr/bin/python3 scripts/build-subpacks.py \
      --id sub-news-demo --name "新闻字幕示例包" \
      --source-lines scripts/sample-subtitles.json \
      --out shop/packages/sub-news-demo.json

输入行格式（Unix 秒 UTC）：
  {"station":"<stationuuid>","start":1764500000,"end":1764500005,
   "orig":"...","trans":"..."}

隔离声明：只读本地转写文件，不连 br-api / subtitle Worker。
"""
import argparse
import datetime
import json
import os

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load_cues(path):
    with open(path, encoding='utf-8') as f:
        d = json.load(f)
    if isinstance(d, dict):
        d = d.get('cues') or d.get('data') or []
    if not isinstance(d, list):
        raise SystemExit('字幕源文件需为 list 或含 cues/data 的 dict')
    out = []
    for i, c in enumerate(d):
        if not isinstance(c, dict):
            continue
        station = str(c.get('station') or c.get('station_uuid') or '').strip()
        try:
            start = int(c['start'])
            end = int(c['end'])
        except (KeyError, TypeError, ValueError):
            continue
        if not station or end <= start:
            continue
        out.append({
            'station': station,
            'start': start,
            'end': end,
            'orig': str(c.get('orig') or '').strip(),
            'trans': str(c.get('trans') or '').strip(),
        })
    if not out:
        raise SystemExit('没有有效 cue（需 station/start/end，且 end > start）')
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--id', required=True)
    ap.add_argument('--name', required=True)
    ap.add_argument('--name-en', default='')
    ap.add_argument('--source-lang', default='en')
    ap.add_argument('--target-lang', default='zh')
    ap.add_argument('--align', choices=['clock', 'elapsed'], default='clock')
    ap.add_argument('--source-lines', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--note', default='')
    args = ap.parse_args()

    note = args.note or ('按本次播放经过秒数对齐（演示/点播），仅在对应时段显示。'
                         if args.align == 'elapsed' else
                         '按 UTC 墙钟时间对齐直播广播，仅在对应时段显示。')
    cues = load_cues(args.source_lines)
    pack = {
        'format': 'rw-subtitle-1',
        'id': args.id,
        'name': args.name,
        'name_en': args.name_en or args.name,
        'source_lang': args.source_lang,
        'target_lang': args.target_lang,
        'align': args.align,
        'generated_at': datetime.datetime.now(datetime.timezone.utc).isoformat(),
        'note': note,
        'cues': cues,
    }
    out = args.out if os.path.isabs(args.out) else os.path.join(BASE, args.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, 'w', encoding='utf-8') as f:
        json.dump(pack, f, ensure_ascii=False, indent=2)
    print('written {} ({} cues)'.format(out, len(cues)))


if __name__ == '__main__':
    main()
