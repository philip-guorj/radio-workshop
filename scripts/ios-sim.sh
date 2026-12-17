#!/usr/bin/env bash
# iOS 模拟器闭环工具（本机验证）
#
# 为什么需要它：模拟器验证涉及「同步 www → 构建 → 安装 → 启动 → 观测」多个步骤，
# 手工敲容易漏步骤（尤其忘同步 assets 会测到旧代码，得出错误结论）。
#
# 用法：
#   bash scripts/ios-sim.sh run            同步资源 + 构建 + 安装 + 启动并打印日志
#   bash scripts/ios-sim.sh build          仅构建
#   bash scripts/ios-sim.sh install        仅安装已构建产物
#   bash scripts/ios-sim.sh launch         启动并持续输出 JS console（Ctrl-C 退出）
#   bash scripts/ios-sim.sh test           运行 XCUITest（UI 自动化 + DOM 断言）
#   bash scripts/ios-sim.sh shot [名字]    截图到 /tmp
#   bash scripts/ios-sim.sh db [SQL]       直接查模拟器内 SQLite（默认统计电台数）
#   bash scripts/ios-sim.sh files          打印 App 数据容器路径（可 cat/ls）
#
# 说明与限制见下方 NOTES。
set -euo pipefail

ROOT=/Users/mac/radio-workshop
IOS="$ROOT/ios/App"
SIM_NAME="${RW_SIM_NAME:-iPhone 17}"
BUNDLE_ID=com.radioworkshop.app
DD="$IOS/build-sim"
APP="$DD/Build/Products/Debug-iphonesimulator/App.app"

log() { printf '\033[36m[ios-sim]\033[0m %s\n' "$*"; }

ensure_booted() {
  if ! xcrun simctl list devices booted | grep -q "$SIM_NAME"; then
    log "启动模拟器 $SIM_NAME"
    xcrun simctl boot "$SIM_NAME" 2>/dev/null || true
    xcrun simctl bootstatus "$SIM_NAME" -b >/dev/null 2>&1 || sleep 5
  fi
}

sync_assets() {
  # 关键：.app 内的 www 是构建时拷贝的，不同步就会测到旧代码
  log "同步 www → ios/App/App/public"
  rsync -a --delete --exclude 'stations_data.js' "$ROOT/www/" "$IOS/App/public/"
}

do_build() {
  log "构建（Debug / iOS Simulator）"
  xcodebuild -workspace "$IOS/App.xcworkspace" -scheme App -configuration Debug \
    -destination "platform=iOS Simulator,name=$SIM_NAME" \
    -derivedDataPath "$DD" build | tail -2
}

do_install() {
  ensure_booted
  log "安装到模拟器"
  xcrun simctl install booted "$APP"
}

do_launch() {
  ensure_booted
  log "启动并输出日志（Capacitor 会把 JS console.log 转发到 stdout）"
  exec xcrun simctl launch --console-pty booted "$BUNDLE_ID"
}

do_test() {
  ensure_booted
  log "运行 XCUITest（注意：App scheme 未配置 test action，故用 RWUITests scheme）"
  rm -rf /tmp/rw-simtest.xcresult
  xcodebuild test -workspace "$IOS/App.xcworkspace" -scheme RWUITests -configuration Debug \
    -destination "platform=iOS Simulator,name=$SIM_NAME" \
    -derivedDataPath "$DD" -resultBundlePath /tmp/rw-simtest.xcresult 2>&1 \
    | grep -E "Test Case|RWSimSmoke|TEST SUCCEEDED|TEST FAILED|error:" || true
  log "截图附件：xcrun xcresulttool export attachments --path /tmp/rw-simtest.xcresult --output-path /tmp/att"
}

do_shot() {
  ensure_booted
  local out="/tmp/rw-ios-${1:-shot}.png"
  xcrun simctl io booted screenshot "$out" >/dev/null 2>&1
  log "截图：$out"
}

do_db() {
  local c
  c=$(xcrun simctl get_app_container booted "$BUNDLE_ID" data)
  local q="${1:-select count(*) as stations from stations;}"
  log "查询 $c/Documents/rwSQLite.db"
  sqlite3 "$c/Documents/rwSQLite.db" "$q"
}

do_files() {
  local c
  c=$(xcrun simctl get_app_container booted "$BUNDLE_ID" data)
  log "数据容器：$c"
  log "沙箱可直读（等价 Android 的 run-as）：Documents / Library/Preferences 等"
  ls -la "$c/Documents" 2>/dev/null || true
}

case "${1:-run}" in
  run)     sync_assets; do_build; do_install; do_launch ;;
  build)   do_build ;;
  install) do_install ;;
  launch)  do_launch ;;
  test)    do_test ;;
  shot)    shift; do_shot "${1:-shot}" ;;
  db)      shift; do_db "${1:-}" ;;
  files)   do_files ;;
  *) echo "未知子命令：$1"; sed -n '6,16p' "$0"; exit 2 ;;
esac

# NOTES
# 模拟器可做：构建、安装、启动、JS console 日志、沙箱文件/SQLite 直读、UI 自动化与 DOM 文本断言、截图。
# 模拟器测不准：真实音频输出与后台播放、锁屏/Now Playing、推送、内购（需 StoreKit 配置）、
#               真机性能与内存压力、iOS 版本矩阵（本机仅装了 27.2）。
# 已知告警：启动时 "JS Eval error A JavaScript exception occurred" 来自 capacitorDidLoad()
#           阶段注入早于页面 JS 上下文，属既有现象，不阻断启动。
