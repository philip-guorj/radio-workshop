# 电台工坊 · UI 架构（照抄寰宇听风 + 本地化适配）

## 一句话
UI 原样照抄寰宇听风（`radio-pwa/www/`），但**零 br-api、零登录**：数据走本机 SQLite 同构库，由用户导入；唯一的 App 内付费点是字幕高级功能（StoreKit IAP）。

## 三条红线（改动时务必守住）
1. **App 内唯一付费入口是字幕 IAP**：月卡 + 1 小时体验 + 恢复购买，全部走 StoreKit；无激活码、无官网链接；`Entitlement` 仍由 `rw-local.js` 桩成恒 VIP、`showVipPrompt` 空操作，字幕权益独立由 `RWLicense` 管。
2. **App 不连 br-api**：`rw-local.js` 的全局 `fetch` 网关硬拦 `breezeradio.com.cn` / `globalbreezeradio.com` 与 `localhost:3000`，返回空桩；`apiFetch/getApiUrl` 全部指向本地。
3. **数据来自用户导入**：`window.LocalDB` 由 `rw-local-db.js` 适配到底层 `StationStore`（原生 SQLite 同构表 / 浏览器 IndexedDB），导入经 `rwImportStations()` 解析落库。

## 关键接缝文件

| 文件 | 作用 |
|---|---|
| `www/rw-local.js` | 本地适配核心：API 桩、Entitlement 恒 VIP、auth 桩、全局 fetch 网关、导入入口 `rwImportStations`、导入 UI 逻辑 |
| `www/rw-iap.js` / `www/rw-license.js` | iOS 字幕 IAP 原生桥与统一权益闸门（Web 仍走官网码） |
| `www/rw-local-db.js` | `window.LocalDB` → `StationStore` 适配（getAll/getByUuid/search/count/clear/bulkImport/getMeta/setMeta） |
| `www/engine/station-store.js` | 双驱动本地库：原生走 capacitor-sqlite 同构表，浏览器回退 IndexedDB；接口 `all/get/save/addMany/remove/clear` |
| `www/engine/sqlite-schema.js` | 与 `radiobreeze.stations` 同构的 DDL（核心列 + FTS5），字段 `station_uuid/url_resolved/countrycode/...` |
| `www/engine/m3u-parse.js` | M3U/M3U8/JSON/CSV 解析，支持 `#EXTINF` 扩展属性（全同构字段） |

## 加载顺序（index.html）
1. 引擎（同步）：`hls.js` → `sqlite-schema.js` → `station-store.js` → `m3u-parse.js` → `batch-parse.js` → `stream-diagnose.js`
2. 适配层（同步）：`rw-local.js` → `rw-local-db.js` → `rw-bridge.js`
3. 寰宇听风 UI 模块（defer）：数百行业务脚本，**不含** iap-*/entitlement/vip-wechat/user-auth/fav-groups-sync/epg-now/subtitle-client/api-manager/local-db/sandbox-*
4. `stream-router.js`（寰宇听风版，提供 `brShouldProxyDirect/StreamRouter` 等播放链路全局）保留，但代理探测经 `rw-local.js` 桩成直连

## 已知取舍
- `station-renderer.js` 的 `_FAV_LOCAL_BASE` 改为同源 `''`，图标不走 br-api 代理（dev-server 对 `/proxy/icon` 返回占位）。
- `i18n-manager.js` 的 `appTitle` 改为「电台工坊 / RadioWorkshop」（它会覆盖 `document.title`）。
- 启动图 `icons/splash-*.png` 沿用寰宇听风（iOS 启动体验），manifest/应用图标用电台工坊品牌。
- 播放器/收藏/搜索/分类/睡眠定时等交互逻辑与寰宇听风一致；「我的」页账号卡替换为「导入清单」入口。
- `scripts/dev-server.js` 对 `/__local__`、`/api/`、`/proxy/icon`、`/icons/` 返回桩，确保本地 dev 零外联零 404。

## 验证
`node scripts/smoke-ui.cjs`（需 dev-server 跑在 8123）：断言零外联、零 JS 错误、导入成功、LocalDB 适配、恒 VIP、无登录 DOM、本地渲染。
`node scripts/selftest.js`：33 项引擎单测（含 IndexedDB 回退路径）。
