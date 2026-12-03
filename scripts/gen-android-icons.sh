#!/usr/bin/env bash
# 把「电台工坊」母版图标灌进 android 各密度 mipmap（legacy + adaptive foreground），
# 自适应图标底色与寰宇听风对齐为 #D5432F（母版背景已由 PIL 重映射为同色，不再渐变偏暗）。
set -e
cd /Users/mac/radio-workshop
SRC="www/icons/rw-appicon-master-1024.png"
RES="android/app/src/main/res"
[ -f "$SRC" ] || { echo "找不到母版 $SRC"; exit 1; }

echo "== legacy ic_launcher.png / ic_launcher_round.png =="
# 密度 → 像素
set -- "mdpi:48" "hdpi:72" "xhdpi:96" "xxhdpi:144" "xxxhdpi:192"
for pair in "$@"; do
  d="${pair%%:*}"; sz="${pair##*:}"
  sips -z "$sz" "$sz" "$SRC" --out "$RES/mipmap-$d/ic_launcher.png"        >/dev/null
  sips -z "$sz" "$sz" "$SRC" --out "$RES/mipmap-$d/ic_launcher_round.png"  >/dev/null
  echo "  $d: $sz px"
done

echo "== adaptive foreground（108dp 画布）=="
# 密度 → 108dp 像素
set -- "mdpi:108" "hdpi:162" "xhdpi:216" "xxhdpi:324" "xxxhdpi:432"
for pair in "$@"; do
  d="${pair%%:*}"; sz="${pair##*:}"
  sips -z "$sz" "$sz" "$SRC" --out "$RES/mipmap-$d/ic_launcher_foreground.png" >/dev/null
  echo "  $d: $sz px"
done

echo "== 自适应图标底色 → #D5432F（与寰宇听风对齐）=="
sed -i '' 's|<color name="ic_launcher_background">#FFFFFF</color>|<color name="ic_launcher_background">#D5432F</color>|' \
  "$RES/values/ic_launcher_background.xml"
cat "$RES/values/ic_launcher_background.xml"

echo "== 验证产物 =="
ls -la "$RES"/mipmap-xxxhdpi/ic_launcher*.png
echo "DONE"
