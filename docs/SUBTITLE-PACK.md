# 电台工坊 · 实时英文字幕（高级功能）

> 2026-12-01 三次修订：**首次提审不包含 IAP，字幕功能整体屏蔽**（见 §零）。
> 2026-11-30 二次修订：字幕是**电台工坊 App 的高级功能**。
> iOS 原生走 **StoreKit IAP**（¥12/月自动续订 + 1 小时免费体验），App 内不放任何激活码输入框或官网购买引导；
> 官网 `radioworkshop.ccbreeze.cloud` 继续卖激活码，但**仅用于网页版 / 安卓版**。
> 早期「预生成字幕 JSON 包」方案已废弃；`engine/subtitle-store.js` 不加载。

## 零、首次提审形态（2026-12-01 起，当前状态）

首次提交 App Store 的包**不含任何 IAP**：不注册 StoreKit 桥、不查商品、不监听交易，
App 内不出现字幕卡片、CC 按钮、价格、购买/恢复购买、激活码输入，也不出现官网购买引导。

| 位置 | 开关 | 当前值 |
|---|---|---|
| `www/rw-config.js` | `RW_CONFIG.subtitlePremium` | `false` |
| `ios/App/App/AppDelegate.swift` | `IAPBridge.featureEnabled` | `false` |

关闭时行为：

- `RWLicense.isUnlocked()` 恒 `false`（即使本地有旧的 IAP 快照或官网码缓存）；`status()` 返回空串。
- `purchase / restore / activate` 一律返回 `feature_disabled`；`products()` 返回空数组。
- `rw-subtitle.js` 在 `DOMContentLoaded` 把 `#rwSubCard` 从 DOM 移除；`index.html` 里该卡片本身也是 `display:none`（fail-safe，脚本异常也不露）。
- `subtitle-client.js` 不创建 CC 按钮、不请求 Worker；防绕过闸门也一并关掉。
- 原生 `IAPBridge.attach()` 直接 return，`window.webkit.messageHandlers.rwIAP` 不存在，JS 侧 `RWIAP.available()` 恒 `false`。

### 上架后打开付费（两处同改，缺一不可）

1. `www/rw-config.js`：`subtitlePremium: true`
2. `ios/App/App/AppDelegate.swift`：`static let featureEnabled = true`
3. `npx cap copy ios` → `xcodebuild` → 新版本号重新提交
4. App Store Connect：`Subtitle Premium` 订阅组 + 上面两个商品**随该版本**一起提交审核
5. 官网 `packs.json` / `catalog.json` 字幕商品描述改回「iOS 请在 App 内订阅」并重新部署

> 只改 JS 不改原生 → 卡片出现但桥不存在，点购买只会报「App Store 暂不可用」；
> 只改原生不改 JS → 审核看不到任何付费入口，白改。两处必须同一次提交。

## 一、为什么改成 IAP

App Store 审核指南 3.1.1 明确禁止用自有机制（license key / 激活码 / 二维码）解锁 App 内数字功能；
3.1.3(b) 的多平台例外也要求同名商品在 App 内可 IAP 购买。中国区没有外链授权路径。
因此把字幕定义在 iOS 端为 IAP 高级功能，官网码退出 iOS 路径，保留给非 App Store 平台。

## 二、两条链路

### iOS（App Store 审核路径）

```
我的 → 实时英文字幕（高级功能）
  ├─ 免费体验 1 小时（非消耗型 Price Tier 0，仅一次）
  ├─ 订阅月卡 ¥12/月（自动续订，可随时取消）
  └─ 恢复购买（AppStore.sync + Transaction.currentEntitlements）
       ↓ StoreKit 已验证交易
RWIAP 桥 → RWLicense 同步权益快照
       ↓
英语台极简播放页点 CC
       ↓ 每 800ms GET subtitle.breezeradio.com.cn/api/subtitle?sn=&url=
寰宇听风同源 Worker（Whisper ASR + 混元/DeepSeek 翻译）
       ↓ {sn, text 原文, translation 译文}
按 HLS 分片序号对齐 → 原文在上、译文在下上屏
```

### Web / PWA（官网路径，不进 App Store）

```
radioworkshop.ccbreeze.cloud 下单（体验码免费 / 月卡 ¥12 微信人工核账）
  → licenseCode RW-SUB-XXXX-XXXX-XXXX
  → 网页版「我的 → 激活字幕」输入
  → POST /api/license/activate → 本地缓存到期 → CC 解锁
```

## 三、商品定义（App Store Connect）

| productId | 类型 | 价格 | 说明 |
|---|---|---|---|
| `com.radioworkshop.app.subtitle.month` | 自动续订订阅 | ¥12 / 月 | 字幕高级功能月卡 |
| `com.radioworkshop.app.subtitle.trial1h` | 非消耗型 | Tier 0（免费） | 1 小时体验，限一次；名称为 `1-Hour Trial` |

订阅组建议 `Subtitle Premium`，本地化名「字幕高级功能 / Subtitle Premium」，
并填写订阅周期、续费规则、隐私政策与使用条款链接。Tier 0 体验项须在 App 内明确说明时长、
到期后不可再用、且不会产生后续扣费（已在 UI 文案中写明）。

## 四、代码位置

| 文件 | 作用 |
|---|---|
| `ios/App/App/AppDelegate.swift` | `IAPBridge`：StoreKit 2 产品查询、购买、恢复、交易监听、权益判定；挂 `rwIAP` 消息处理器。`featureEnabled` 是原生总闸 |
| `www/rw-config.js` | 功能开关单一真源（`subtitlePremium`），`window.RWFeature(name)` 统一读取 |
| `www/rw-iap.js` | JS↔原生桥：Promise 化 `status/products/purchase/restore`，交易推送转 `rw:license-changed` |
| `www/rw-license.js` | 统一权益闸门：iOS 读 IAP 快照，Web 读官网码缓存；`isUnlocked()` 保持同步；开关关闭恒 `false` |
| `www/rw-subtitle.js` | iOS 显示购买/体验/恢复按钮（无码框）；Web 显示激活码输入；开关关闭整卡移除 |
| `www/index.html` | 「我的」页双版本 UI 容器（`#rwSubIapBox` / `#rwSubWebBox`） |
| `www/subtitle-client.js` | 寰宇听风同源实时字幕；未开通时 CC 按钮隐藏，点 CC 未开通走 IAP |
| `www/rw-local.js` | fetch 网关放行 `subtitle.breezeradio.com.cn`（唯一例外的 breezeradio 域名） |

字幕只对英语台开放（`localSupportsStation` 按 `language` 映射）；未开通时 CC 按钮完全隐藏。

## 五、官网商品（仅 Web / 安卓）

`packs.json` / `catalog.json` 中两个 `kind: license` 商品：

| id | 价格 | 时长 | 用途 |
|---|---|---|---|
| `sub-demo-free` | 免费 | 1 小时 | 网页/安卓体验码 |
| `sub-news-daily` | ¥12 | 30 天 | 网页/安卓月卡 |

商品描述已注明「激活码适用于网页版 / 安卓版；iOS 版字幕暂未开放」。官网发码链路（`server/license.js`、`/api/license/activate`、一码一设备、首次激活计时）保持不变。

> 首提屏蔽期间，官网商品描述**不要**写「iOS 请在 App 内订阅」——App 里此时并没有订阅入口，属自相矛盾。
> IAP 真正上线后再把那句改回来。

## 六、运营注意

- **Worker 白名单**：`subtitle.breezeradio.com.cn` 需放行 `capacitor://localhost`（iOS WebView）；
  若网页版使用字幕，还需在寰宇听风 Worker（`subtitle-worker/src/index.ts:43`）加 `radioworkshop.ccbreeze.cloud`。
- **额度**：Worker 每日 1 小时/设备硬限制是防滥用，与 IAP 月卡时长无关。
- **离线**：字幕本身必须联网；IAP 快照本地缓存到期时间，短期断网不影响 `isUnlocked()`。
- **换设备**：IAP 由 Apple ID 管理，登录同一 Apple ID 后「恢复购买」即可；官网码仍一码一设备。
- **沙箱测试**：App Store Connect 沙箱账号可测试订阅与体验项；体验项购买一次后同账号不可重复。

## 七、测试

- `node scripts/selftest.js`：引擎 33 项。
- `node scripts/selftest-iap.js`：24 项。先验首提屏蔽态（恒不解锁、零 StoreKit 调用、购买/恢复/激活被拒），再打开开关验 IAP 权益链路。
- `node scripts/smoke-ui.cjs`：浏览器冒烟。第 1–7 节在 `http://localhost` 下临时把开关打开，验证 IAP/码链路、零 br-api 外联、零 JS 错误、字幕上屏；第 8 节用全新 context 验证默认包：卡片不在 DOM、无码框、无 CC、页面无 `¥12/订阅/恢复购买/激活码/高级功能` 字样。
- `npx cap copy ios` + `xcodebuild`（本机）确认 Swift 编译与资源同步。
