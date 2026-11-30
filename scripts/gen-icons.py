#!/usr/bin/env python3
"""生成纯色 App 图标占位（深蓝底 + 白色「电台波」弧线）。纯 stdlib，无 PIL。"""
import struct, zlib, os, math

def make_png(size, out):
    # 深蓝底
    bg = (14, 15, 17)
    fg = (76, 195, 255)
    px = [[bg for _ in range(size)] for _ in range(size)]
    cx = cy = size // 2
    r0 = int(size * 0.12)
    # 中心圆点
    for y in range(size):
        for x in range(size):
            if (x - cx) ** 2 + (y - cy) ** 2 <= r0 ** 2:
                px[y][x] = fg
    # 三道弧线（右半，表示广播波）
    for ring in (0.24, 0.36, 0.48):
        rr = int(size * ring)
        for y in range(size):
            for x in range(size):
                dx, dy = x - cx, y - cy
                d = math.sqrt(dx * dx + dy * dy)
                if dx >= 0 and abs(d - rr) <= max(1, int(size * 0.015)):
                    px[y][x] = fg
    raw = bytearray()
    for row in px:
        raw.append(0)
        for p in row:
            raw += bytes((p[0], p[1], p[2], 255))
    sig = b"\x89PNG\r\n\x1a\n"
    def chunk(t, data):
        c = t + data
        return struct.pack(">I", len(data)) + c + struct.pack(">I", zlib.crc32(c) & 0xffffffff)
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    png = sig + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")
    with open(out, "wb") as f:
        f.write(png)

base = os.path.join(os.path.dirname(__file__), "..", "www", "icons")
os.makedirs(base, exist_ok=True)
make_png(1024, os.path.join(base, "icon-1024.png"))
make_png(512, os.path.join(base, "icon-512.png"))
make_png(192, os.path.join(base, "icon-192.png"))
make_png(180, os.path.join(base, "icon-180.png"))
print("icons ok:", sorted(os.listdir(base)))
