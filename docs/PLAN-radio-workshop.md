# 电台工坊 / RadioWorkshop · 项目规划

> 独立新项目，与「寰宇听风」完全隔离，单独上架 App Store。
> 定位：用户自建电台信息处理工具（空库起步，策展权归用户）。
> 基线：`0.1.0`，commit `e55e700`。
> 商业模式见 `BUSINESS-LEGAL.md`（Route A：App 免费 + 字幕高级功能走 StoreKit IAP + 官网卖类型包）。

---

## 1. 定位与隔离边界（不可逆）

| 维度 | 决策 |
|---|---|
| 仓库 / App / bundle | 独立：`/Users/mac/radio-workshop`、`com.radioworkshop.app`，与 `radio-pwa` 平级零耦合 |
| 目录 | **不继承**寰宇听风全球电台库；空库起步，台目只来自 手填 / M3U 导入 / 用户主动示例 |
| 引擎 | **代码层借鉴**已验证的流路由思路（自包含重写），不拷贝寰宇听风 40 文件耦合引擎 |
| 后端 | 数据**纯本地**（IndexedDB + 本机文件）；br-api 仅当**流代理**（技术转发解 CORS/墙外直连），不继承其目录/账号 |
| 版本 | 独立 build 号，不与寰宇听风共用 versionCode |
| 法律 | 定位=工具而非内容分发平台，根本上拆 TuneIn 式著作权风险（见 `BUSINESS-LEGAL.md`） |

---

## 2. 架构

### 2.1 前端（`www/` 唯一真源，Capacitor webDir）

```
engine/
  hls.js             已验证 HLS 播放器（单文件，拷入）
  stream-router.js   流路由：HLS/MP3/ICEcast/AAC 识别 + http→https 升级 + 代理兜底决策
  station-store.js   本地电台库：IndexedDB 持久化 + url 归一化去重哈希（FNV-1a）
  m3u-parse.js       M3U/M3U8/PLS 解析（#EXTINF + .pls INI）
  stream-diagnose.js 流体检：可达 / CORS / 是否需代理 / 格式
index.html           单页：电台库 + 添加 + 导入 + 播放
app.js               胶水层：渲染库 / 添加 / M3U 导入 / 示例 / 体检 / 播放(HLS 直连失败降代理)
i18n.js              中英文案
rw-bridge.js         JS↔原生桥：NowPlaying 同步 + 锁屏命令转接（仅 Capacitor 原生生效）
styles.css           深色极简
manifest.json / icons/
```

**已验证**：`node scripts/selftest.js` → 17 项纯函数自测全过（M3U 解析 / 流类型探测 / 路由升级+代理 / 去重哈希 / 体检 API）。

### 2.2 iOS 壳（`ios/App`，Capacitor）

- `AudioController.swift`（自包含，**不复用**寰宇听风 3302 行耦合桥）：
  - `AVAudioSession(.playback)` → Web `<audio>`/hls.js 后台/锁屏出声
  - 锁屏/控制中心 Now Playing（标题 + PlaybackRate）
  - 远程控制（播放/暂停/停止）→ `evaluateJavaScript` 回 web 驱动实际音频
  - `WKScriptMessageHandler` 消息名 `rwAudio`，幂等去重用 `NSHashTable.weakObjects()`
- `AppDelegate.swift`：配置后台音频 + 异步 attach WebView（重试 10 次）
- `Info.plist`：`UIBackgroundModes=[audio]` + ATS 允许任意加载（电台流多为 http）+ `ITSAppUsesNonExemptEncryption=false`
- **已验证**：`xcodebuild`（simulator）→ **BUILD SUCCEEDED**

### 2.3 引擎复用边界（明确不越界）

br-api 流代理 `https://breezeradio.com.cn/proxy/audio?url=` 只作**技术转发**：
- ✅ 用于解 CORS 受限 / 墙外直连不可达
- ❌ 不连 br-api 的全球 `stations` 目录、不连其账号/权益服务
- 用户每只连/只播**自己录入**的台

---

## 3. 三大工具模块（已落地程度）

| 模块 | 价值点 | 状态 |
|---|---|---|
| **流体检** | 粘贴/选中 URL → 格式/可达/CORS/是否需代理 诊断卡 | ✅ 引擎 `stream-diagnose.js` + 界面已接，纯函数自测过 |
| **M3U 导入** | 拖清单（.m3u/.m3u8/.pls）→ 去重 → 落本地库 | ✅ 引擎 `m3u-parse.js` + 界面已接，自测过 |
| **个人电台库** | 手填/导入/示例 多来源 + 去重 + IndexedDB 持久化 | ✅ 引擎 `station-store.js` + 界面已接，自测过 |

冷启动：示例清单（新闻/音乐各几台）**用户主动点才加载**，非 App 自动分发。

---

## 4. 路线图

### M1 · 出声验证（当前）
- [ ] 模拟器跑真实 HLS 台，确认后台/锁屏出声链路通（**目前只验了编译 + 纯函数，未实测出声**）
- [ ] 直连失败→代理兜底的端到端路径实测
- 验收：锁屏点播放/暂停/停止生效；后台 30s 仍出声。

### M2 · App Store 物料
- [ ] 替换占位图标（`scripts/gen-icons.py` 现为纯色）
- [ ] ASC 元数据（名称/副标题/描述/关键词，**工具定位**，去「全球/thousands」）
- [ ] 隐私数据收集问卷（本地存储 + 代理转发声明）
- [ ] 截图（工具界面，不露全球目录）
- 验收：ASC 后台填完可提审。

### M3 · 官网卖包（Route A 另一半，独立建设）
- [ ] 官网「电台信息包」商店：按 新闻/音乐/地区 等类型打包 M3U/数据文件
- [ ] 付费 + 下载流程（用户在浏览器完成）
- [ ] App 导入体验对齐（系统文件 App / 剪贴板 → 导入）
- [ ] takedown 机制（投诉→下架包，24h）
- 验收：官网可买→可下载→App 可导入→可播。

### M4 · 提审
- [ ] 出 store 签名 IPA（`build_ipa.sh`，需先备 ASC 上传凭据/描述文件）
- [ ] 提审，按 `BUSINESS-LEGAL.md` §2 回复审核
- 验收：上架 App Store。

---

## 5. 合规红线（提审前逐条自查，源自 BUSINESS-LEGAL §2）

- ✅ 唯一 IAP 是字幕高级功能（StoreKit 月卡 + 1 小时体验 + 恢复购买）；无第三方支付 SDK
- ⏸ 首提版本 IAP 整体屏蔽（`rw-config.js` subtitlePremium=false + `IAPBridge.featureEnabled=false`），上架后再开
- ❌ iOS 端无激活码输入框、无官网购买链接/二维码、无「去官网更便宜」引导
- ❌ 除字幕卡片外，不出现「购买/充值/VIP/去官网领」字样
- ❌ 不做「连接共享全球目录」功能
- ✅ 导入功能**通用化命名**（「导入 M3U / 导入清单」，任何 M3U 可导）
- ✅ 免费 App 有**独立完整价值**（手填+导入+体检+库管理+播放），非「壳+付费数据」
- ✅ App 内「关于」明示：不托管/不分发音频，流来自电台公开端点，提供 takedown 通道

---

## 6. 风险与缓解（详见 BUSINESS-LEGAL §4）

| 风险 | 缓解 |
|---|---|
| 官网类型包仍是「你策展的分发」，残留 TuneIn 式暴露 | 用户主动下载+导入（策展权归用户）；takedown 兜底；优先低商业性类型（新闻/谈话>流行乐）；不做跨地域 targeting |
| 出声链路未实测 | M1 优先 |
| 官网类型包仍有策展暴露 | 用户主动下载+导入；takedown 兜底；App 只做通用导入 |
| 字幕 IAP 审核 | 严格走 StoreKit：无码、无外链、提供恢复购买与完整订阅披露 |

---

## 7. 常用命令

```bash
node scripts/selftest.js        # 引擎纯函数自测
npm run dev                     # 本地静态 dev server（:8080）
npx cap sync ios                # web 资产同步进壳（pod install 自动）
cd ios/App && xcodebuild -workspace App.xcworkspace -scheme App -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' -configuration Debug build   # 壳编译验证
cd ios/App && ./build_ipa.sh [--upload]   # 出 IPA（--upload 推 ASC，需逐次批准）
```
