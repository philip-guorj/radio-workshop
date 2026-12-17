#!/usr/bin/env python3
"""生成电台工坊正式 App 图标（纯 stdlib，无 PIL 依赖）。

母图 1024×1024，设计：
  - 背景：#D5432F（品牌红）→ #A82A1B 垂直渐变
  - 图形：白色「电台波」（中心圆点 + 右半三道弧线 + 左半镜像），
    与 gen-icons.py 占位图同构，但加粗描边 + 2x 超采样抗锯齿，达到商店级质量
  - iOS App Store 要求图标本身不带圆角（系统自动 mask 成 squircle）

输出：
  ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png（替换占位纯色块）

用法：
  python3 scripts/gen-app-icon.py          # 出 1024 母图并覆盖 AppIcon.appiconset
  python3 scripts/gen-app-icon.py --check  # 只渲染到 /tmp 供预览，不写壳
"""
import struct, zlib, os, sys, math

SIZE = 1024
SS = 3  # 超采样倍数（3x 渲染后下采样，弧线平滑）

# ── 颜色（0-255）──
BG_TOP = (213, 67, 47)     # #D5432F 品牌红
BG_BOT = (150, 38, 22)     # 深一档，纵深感
FG = (255, 255, 255)


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def render():
    S = SIZE * SS
    # 预渲染「前景蒙版」：1 = 前景（白色），0 = 背景
    fg = [[0] * S for _ in range(S)]
    cx = cy = S // 2

    # 中心圆点（半径 13%）
    r0 = int(S * 0.13)
    # 三道弧线（右半 + 左半镜像），半径 26% / 40% / 54%，线宽 ~3.2%
    rings = (0.26, 0.40, 0.54)
    lw = max(2, int(S * 0.032))

    for y in range(S):
        for x in range(S):
            dx, dy = x - cx, y - cy
            d = math.sqrt(dx * dx + dy * dy)
            if d <= r0:
                fg[y][x] = 1
                continue
            for rr in (int(S * k) for k in rings):
                # 右半：dx >= 0；左半：dx <= 0（镜像）
                if (dx >= 0 and abs(d - rr) <= lw) or (dx <= 0 and abs(d - rr) <= lw):
                    fg[y][x] = 1
                    break

    # 下采样（3x → 1x，盒式过滤 + 抗锯齿）
    out = [[(0, 0, 0)] * SIZE for _ in range(SIZE)]
    for Y in range(SIZE):
        y0 = Y * SS
        for X in range(SIZE):
            x0 = X * SS
            # 平均 SS×SS 块：前景面积比 → 白色与背景渐变混色
            count = 0
            fsum = 0
            for dy in range(SS):
                row = fg[y0 + dy]
                base = row[x0:x0 + SS]
                fsum += sum(base)
                count += SS
            t = fsum / count  # 0..1 前景占比
            bg = lerp(BG_TOP, BG_BOT, Y / SIZE)
            out[Y][X] = lerp(bg, FG, t)
    return out


def write_png(px, path):
    h, w = len(px), len(px[0])
    raw = bytearray()
    for row in px:
        raw.append(0)  # filter: none
        for (r, g, b) in row:
            raw += bytes((r, g, b, 255))
    sig = b"\x89PNG\r\n\x1a\n"

    def chunk(name, data):
        c = name + data
        return struct.pack(">I", len(data)) + c + struct.pack(">I", zlib.crc32(c) & 0xffffffff)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    png = sig + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)
    print("wrote", path, len(png), "bytes")


def main():
    check = "--check" in sys.argv
    px = render()
    base = os.path.dirname(os.path.abspath(__file__))
    if check:
        write_png(px, "/tmp/rw-appicon-preview-1024.png")
        return
    target = os.path.join(base, "..", "ios", "App", "App", "Assets.xcassets",
                          "AppIcon.appiconset", "AppIcon-512@2x.png")
    target = os.path.abspath(target)
    backup = target + ".bak"
    if os.path.exists(target) and not os.path.exists(backup):
        os.replace(target, backup)
        print("backed up old icon →", backup)
    write_png(px, target)
    print("done. 记得：npx cap copy ios && ./build_ipa.sh 重新出包")


if __name__ == "__main__":
    main()
