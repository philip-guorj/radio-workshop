#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
生成「电台全包」：把 shop/master/rw-full.json 全池导出为一个 M3U8。

复用 scripts/build-all-packs.py 的 to_m3u8/_fix_url/_station_name 口径，
保证与商店里各类型包格式完全一致（属性在逗号前、台名可含逗号）。

用法：
  python3 scripts/build-full-m3u8.py [--in shop/master/rw-full.json] [--out dist/...]
"""
import argparse
import importlib.util
import json
import os
import sys


def load_builder():
    """按文件路径加载 build-all-packs.py（模块名含连字符，不能直接 import）。"""
    here = os.path.dirname(os.path.abspath(__file__))
    path = os.path.join(here, 'build-all-packs.py')
    spec = importlib.util.spec_from_file_location('build_all_packs', path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def main():
    ap = argparse.ArgumentParser()
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    ap.add_argument('--in', dest='inp', default=os.path.join(here, 'shop/master/rw-full.json'))
    ap.add_argument('--out', dest='out', default=os.path.join(here, 'dist/rw-full.m3u8'))
    args = ap.parse_args()

    mod = load_builder()

    with open(args.inp, encoding='utf-8') as f:
        data = json.load(f)

    # master 可能是 {stations:[...]} 或裸数组
    stations = data.get('stations') if isinstance(data, dict) else data
    if not stations:
        print('错误：输入文件没有 stations', file=sys.stderr)
        return 1

    total_in = len(stations)

    # 只保留有 url 的条目；去重（同一 url 只留第一条，避免列表里重复台）
    seen = set()
    kept = []
    dropped_no_url = 0
    dropped_dup = 0
    for s in stations:
        url = mod._fix_url(s.get('url') or s.get('url_resolved') or '')
        if not url or not url.lower().startswith(('http://', 'https://')):
            dropped_no_url += 1
            continue
        key = url.strip().lower()
        if key in seen:
            dropped_dup += 1
            continue
        seen.add(key)
        # 用规范化后的 url 参与输出
        s = dict(s)
        s['url'] = url
        kept.append(s)

    pack = {'title': '电台工坊 · 全量电台包（%d 台）' % len(kept)}
    text = mod.to_m3u8(pack, kept)

    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)

    size = os.path.getsize(args.out)
    print('输入      : %s (%d 台)' % (args.inp, total_in))
    print('无有效 URL: %d 台（已剔除）' % dropped_no_url)
    print('重复 URL  : %d 台（已去重）' % dropped_dup)
    print('输出      : %s' % args.out)
    print('台数      : %d' % len(kept))
    print('大小      : %.2f MB' % (size / 1024 / 1024))
    return 0


if __name__ == '__main__':
    sys.exit(main())
