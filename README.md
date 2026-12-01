# 电台工坊 / RadioWorkshop

你自己的电台信息处理工具。**独立于「寰宇听风」**——独立仓库、独立 App、独立 bundle id，零共享目录、零共享账号。单独上架 App Store。

## 定位

- 空库起步：App 不带任何全球电台目录、不做自动策展分发。
- 台目来源：用户手填 / 导入 M3U·M3U8·PL 清单 / 加载用户主动触发的示例清单。
- 核心工具价值：**流体检**（这个台在我这儿能不能稳定放）+ **M3U 批量导入** + **个人电台库管理**（IndexedDB 本地持久化）。

## 与「寰宇听风」的边界

| 维度 | 做法 |
|---|---|
| 引擎 | **复用思路**：流路由（HLS/MP3/ICEcast/ICEcast 端口识别、http→https 升级、代理兜底）借鉴已验证经验，**自包含重写**，不拷贝寰宇听风 40 个耦合文件 |
| 代理 | 仅把 br-api 流代理当**技术转发**用（解 CORS/墙外直连不可达），**不继承其全球目录** |
| 目录 | **不继承**。`stations_data.js` / 自动歌单一律不带 |
| 账号 | 纯本地（IndexedDB + 本机文件），**不连 br-api 账号/目录服务** |
| 隔离 | 独立 bundle id `com.radioworkshop.app`、独立 App、独立 git 仓库 |

> 法律说明：定位从「平台聚合分发」转为「用户自建工具」，策展权归用户，从根本上降低 TuneIn 式著作权风险。App 内唯一付费点是实时英文字幕高级功能（StoreKit IAP）；电台数据仍在官网卖，用户自行导入，详见 `docs/BUSINESS-LEGAL.md`。

## 技术形态

- 前端：无框架原生 JS，`www/` 为唯一真源（Capacitor webDir）。
- 引擎：`www/engine/`（stream-router / station-store / m3u-parse / stream-diagnose + 已验证的 `hls.js`）。
- 壳：Capacitor iOS（`ios/App`，沿用 `build_ipa.sh` + store 签名回退 + ASC 上传工具链）。
- 本地自测：`node scripts/selftest.js`（纯函数）+ `npm run dev`（静态 www）。

## 常用命令

```bash
npm run dev            # node scripts/dev-server.js 8080
node scripts/selftest.js   # 引擎纯函数自测
npm run sync           # npx cap sync ios
cd ios/App && ./build_ipa.sh [--upload]   # 出 IPA（store 签名；--upload 推 ASC 需逐次批准）
```

## 结构

```
www/
  index.html            主界面（单页：电台库 + 添加 + 导入 + 播放）
  app.js                胶水层（把 engine 接到界面）
  i18n.js               中英文案
  styles.css            样式（深色、极简）
  manifest.json         PWA/Capacitor manifest
  engine/
    hls.js              已验证 HLS 播放器（单文件）
    stream-router.js    流路由（类型识别 + 直连/代理决策）
    station-store.js    本地电台库（IndexedDB + url 归一化去重）
    m3u-parse.js        M3U/M3U8/PL 解析
    stream-diagnose.js  流体检（可达/CORS/代理判定）
ios/                    Capacitor iOS 壳（build_ipa.sh + 签名回退）
scripts/
  dev-server.js         本地静态服务
  selftest.js           引擎自测
  sync-ios-shell.sh     从 radio-pwa 拷贝并裁剪 iOS 壳（一次性）
```

## 商业模型

- App 本身免费：手填 / M3U 导入 / 流体检 / 本地库 / 播放。
- App 内唯一 IAP：「实时英文字幕」高级功能（¥12/月自动续订 + 1 小时免费体验 + 恢复购买）。
- **首次提交审核的包不含 IAP**：`www/rw-config.js` 的 `subtitlePremium=false` 且原生 `IAPBridge.featureEnabled=false`，字幕卡片/CC/购买入口全部不出现；上架后再两处同改打开（步骤见 `docs/SUBTITLE-PACK.md` §零）。
- 官网 `radioworkshop.ccbreeze.cloud` 卖电台数据包与字幕激活码；激活码仅用于网页版 / 安卓版，iOS 版字幕暂未开放（IAP 后续版本上线）。
