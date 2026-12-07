# 电台工坊 · 官网商店部署（radioworkshop.ccbreeze.cloud）

> Route A 另一半：官网卖「电台信息类型包」，用户在浏览器买 → 下载 m3u/json → **手动导入** App。
> App 内唯一付费入口是字幕高级功能 IAP；数据包支付与发货全在官网，与 App 代码解耦（见 `docs/BUSINESS-LEGAL.md`）。

## 0. 目录与产物

```
shop/
  packs.json        包目录 + 选台规则（select.any_tag / lang / limit / price，支持每包独立 master）
  catalog.json      build-packs 生成的商店目录（含各包台数，前端读它）
  master/*.json     master 池（寰宇听风离线导出文件，非连库；rw-200.json + 华语 rw-zh.json）
  packages/*.m3u8|json   build-packs 生成的可下载包文件
  web/              商店前端（移动端优先：index.html / shop.js / styles.css + wechat-pay-qr.png 收款码占位）
  server/
    server.js       零依赖 Node 服务端（静态 + /api + /download + 订单轮询/核账/批量下单）
    gateway.js      可插拔支付网关（manual / wechat 收款码：一个订单含多包，一次付款逐包签发；stripe / alipay 占位）
  orders/           订单 + 一次性下载 token（.gitignore，不入库）
  DEPLOY.md         本文
```

历史起点为 5 个精选包（free-experience / news-talk / classical-jazz / pop-rock / chinese-mandarin）；当前目录为 181 个包（磁贴 67 + 国家 105 + 全库/精选 2 + 原有 7），详见 §1.0 与 `catalog.json`。

环境变量（`server.js`）：`GATEWAY`（manual|wechat|stripe|alipay）、`RW_ADMIN_TOKEN`（wechat 人工核账口令）、`PORT`。

## 1. 本机全流程（零依赖，可立即验证）

```bash
cd /Users/mac/radio-workshop
# ① 生成电台包文件 + catalog（master 池已就绪 shop/master/rw-200.json）
/usr/bin/python3 scripts/build-packs.py
# ② 起商店（默认 GATEWAY=manual，零外部依赖即可 逛→下单→签发→下载→App 导入）
GATEWAY=manual node shop/server/server.js 8090
# 开 http://localhost:8090/
```

### 1.0 全量包（179 个，2026-11-30 新增）

按 App 探索页 67 个磁贴 + 104 个国家（≥20 台）+ 小国合集 + 原有精选/字幕包，共 **179 个包**。构建链：

```bash
# ① 离线导出全量 master 池（只读寰宇听风库，构建期一次性；不改寰宇听风代码）
/usr/bin/python3 scripts/export-master.py            # → shop/master/rw-full.json (46992 台, 21.5 MB)
# ② 固化服务端口径（_CAT_MAP/场景整词反排除/语言码/洲映射/磁贴清单 → tile-rules.json）
#    此文件已生成，筛选规则变更时才需重做
# ③ 切包：67 磁贴 + 105 国家 + 7 原有 = 179 包，每包 ≤500 台
/usr/bin/python3 scripts/build-all-packs.py
```

**定价（2026-11-30 用户定稿，向上靠档）**：<100 台 ¥0.1（免费包除外）/ 100–200 ¥0.5 / 200–500 ¥1 / 500–2000 ¥5 / 2000–5000 ¥10 / 全库(46992 台) ¥99。边界：500 归 ¥1、2000 归 ¥5、5000 归 ¥10。全库包 `all-stations` + 精选包 `top-5000` 在 `featured` 组；字幕包独立定价不受此表约束。每包在 catalog 与包 JSON 中标注 `lossless_count` / `normal_count`（无损口径同寰宇听风：非视频流且 bitrate≥320 或 codec∈FLAC/ALAC/WAV），前端卡片显示「含无损 N 台」。

**追加修正（同日）**：`build-all-packs.py` 末尾统一后处理——① `type=free` 的免费包（体验包 / 字幕体验包）保持 ¥0；② 其余算出的 ¥0 包一律改 ¥0.1（67 个）；③ 音乐类包（`group=catMusic` 的 8 个 + 精选 `classical-jazz`/`pop-rock`）价格下限 ¥1。最终价格分布：¥0×2 / ¥0.1×67 / ¥0.5×29 / ¥1×26 / ¥5×54 / ¥10×1 / ¥99×1 / 字幕¥12×1。

**注意**：`build-all-packs.py` 会重写 `packs.json` 和 `catalog.json`；字幕激活码商品（`kind=license`）保留自身价格与时长，不用台数定价覆盖。7 个原有包由 `KEEP_GROUPS` 映射分组，国家包带 `country_code`，**181 个包全部有 group**，都能被筛选器定位。商店前端支持 9 个一级分组（全部/精选/场景/音乐/内容/语言/洲/国家/字幕）+ 二级细分下拉 + 关键词搜索（含中英标题/分类/包号/国家码）+ 顶部定价说明。

2026-11-30 复建后：共 **181 包**（磁贴 67 + 国家 105 + 全库/精选 2 + 原有 7），包目录 112MB（全库包 JSON 30MB / m3u8 6.3MB，5000 台包 3.4MB）。分类包上限 2000 台，全库包不受上限。价格分布：¥99×1 / ¥10×1 / ¥5×54 / ¥1×24 / ¥0.5×29 / 免费×71 / 字幕¥12×1。

#### 包内 M3U 格式（2026-12-06 改版）

包文件统一用**标准 IPTV 写法**：扩展属性在逗号前，逗号后是纯台名。

```
#EXTINF:-1 tvg-country="US" tvg-language="english" tvg-logo="https://…/icon.png" country="United States" codec="AAC" bitrate="320" tags="rock,alternative" homepage="https://…",Radio Paradise Rock Mix
http://stream.radioparadise.com/rock-320
```

- 标准属性：`tvg-country`（←countrycode）、`tvg-language`（←language）、`tvg-logo`（←favicon），VLC / Kodi / IPTVnator 直接认。
- 本库扩展属性（播放器忽略、App 解析器读入本地表）：`country` / `codec` / `bitrate` / `hls` / `stream_type` / `tags` / `homepage`。
- 台名里的逗号（`Radio Orion 96,6 FM`）原样保留；旧写法为兼容旧解析器会把逗号替成全角「，」。
- 上游脏值（`http:host/x` 少两个斜杠、`name` 为空、`favicon="null"`）在生成时已修正/兜底，不写进包。

改版后 m3u8 体积 6.3MB → 12MB（全库包），因为补上了此前缺失的标签/图标/码率；同一份信息的 json 仍是 31MB。改版背景是 App 解析器修好了「属性在逗号前」的标准写法（详见 `www/engine/m3u-parse.js` 与 `scripts/selftest.js`）。

回归：`node scripts/verify-shop-packs.cjs` —— 179 个电台包全量校验（条数 = catalog、台名无污染、无老式写法、url 合法、属性覆盖），当前 **899 项全过**。


手动验收（对齐 M3）：
- `GET /api/catalog` → 181 个包，全部带 `group`
- 手机视口：筛选到任一包 → 点「加入购物车」→ 底部条「查看购物车」→「统一结账」→ 逐个下载按钮
- 免费包（free-experience）：加购结账后直接签发 `/download/<token>` → 下 m3u8/json
- 付费包：manual 网关下也能拿到链接（演示用）；真实收款见 §3
- 下载的文件丢进电台工坊 App「我的 → 导入电台清单」→ 进库可播 ✅
- 字幕码（sub-demo-free 免费 / sub-news-daily ¥12）：结账后显示 `RW-SUB-…` 激活码 → **网页版 / 安卓版**「我的 → 激活字幕」输入 → 英文台点 CC 上屏 ✅。iOS 走 App 内 IAP，不输码（见 §1.1）。
- 凭订单号取回：购物车抽屉里保存最近 5 个订单号，刷新后输入即可重新显示下载/激活码（等待付款的订单也能回来取）。

### 1.2 购物车批量结算（2026-11-30 上线）

- 前端把选中的包号存入 `localStorage`（`rw-shop-cart-v1`），手机底部常驻购物车条；一单可含电台包 + 字幕码，合计 = 各包价格之和。
- `POST /api/checkout` 请求 `{ "packIds": ["free-experience", "tile-chill", ...], "payer": {} }`（兼容老的单包 `packId`）。
- 返回 `{ orderId, status, amount_cny, downloads:[{packId,title,url,kind}], licenseCodes:[{packId,title,code}], bundleUrl?, qrUrl?, note }`。
- **合并下载（2026-12-05）**：订单含 ≥2 个电台包时，签发 `bundleUrl: '/download-all/<token>'`（订单字段 `bundleToken`）。`GET /download-all/<token>?fmt=m3u8|json` 把订单内所有电台包合成**一个文件**，按流地址 `url` 去重（m3u8 保留 EXTINF 元数据、json 保留全字段并写 `packs[]` 来源）。前端下载面板顶部显示「📦 合并包（推荐）」，原来的逐包链接仍保留。买家一次付款 → 一次下载 → 在 App「我的 → 导入清单」导入一次即可。单包订单不签发 `bundleUrl`。
- manual / 0 元：`status=paid`，立即逐包签发；wechat 付费：`status=pending` + 收款码，核账后 `status()` 与凭证接口返回同样的 `downloads[]/licenseCodes[]/bundleUrl`。
- `GET /api/order/status?orderId=...` 是买家轮询与「凭订单号取回」的统一入口；`GET /download/<token>?fmt=m3u8|json` 通过订单内逐包 token 鉴权（老单 `dlToken` 仍可用）。
- **核账金额 = 购物车总额**，不是单个包价；`POST /api/order/proof` 的 OCR 校验也按 `rec.amount_cny` 比对，防止批量单被按单包价误放。
- 关键步骤「反悔」：筛选栏「↩ 清除筛选，重新选」；购物车抽屉可移除/改选；结账结果区「↩ 回商店改选」回到编辑抽屉；订单生成后锁定购物车（未付款防止误触改单），解锁后仍可回商店继续加购新单；语言切换不丢筛选与购物车状态。
- 长列表搜索：细分选项 > 5 项时（国家 105 / 语言 32 / 洲 6 等）自动出现「搜索」自动补全输入框（输入过滤 + 点选即生效 + Esc 清空 + 点别处收起），原生 `select` 视觉隐藏保留可访问性兜底；≤ 5 项（如精选 2、内容 1 等）只用原生下拉。
- 测试覆盖：390×844 手机视口 179 卡（已去字幕包）无横向溢出；国家→德国筛出 1 包；包号直达；3 包一次结账（1 合并行 + 3 包行 = 8 链接，首个下载为 `radioworkshop-bundle.m3u8`）；刷新凭订单号取回（合并行一并恢复）；wechat pending → confirm → 自动解锁；反悔路径、长列表搜索 Playwright 全 PASS，零 JS 错误。合并文件经 `M3U.parse(text,'auto')` 实测 533 台全解析（m3u8 / json 同结果）。

### 1.1 字幕高级功能：iOS IAP / Web 激活码（2026-11-30 二次修订）

字幕不是数据包，而是**寰宇听风同源的实时英文字幕服务**。完整链路见 `docs/SUBTITLE-PACK.md`。

**iOS（App Store 审核路径）**：字幕是高级功能，唯一付费入口是 StoreKit IAP。
- `com.radioworkshop.app.subtitle.month`：自动续订订阅 ¥12/月。
- `com.radioworkshop.app.subtitle.trial1h`：非消耗型 Price Tier 0，1 小时体验，限一次。
- App 内提供「恢复购买」；权益由 `Transaction.currentEntitlements` 验证，无激活码、无官网引导。
- App 内不展示官网 URL / 激活码输入框，规避审核指南 3.1.1。

**官网（仅 Web / 安卓）**：两个 `kind: license` 商品，无文件、无下载链接：

| id | 价格 | 时长 | license_type |
|---|---|---|---|
| `sub-demo-free` | 免费 | 1 小时 | trial |
| `sub-news-daily` | ¥12 | 30 天 | monthly |

运营步骤：
- 买家下单 → 免费码直接签发；付费码 `pending` → 卖家核到账后 `POST /api/order/confirm`（§3.1）→ 返回 `licenseCode`。
- 买家在**网页版 / 安卓版**「我的 → 激活字幕」输入码，首次激活才开始计时，一码绑一设备；iOS 用户请在 App 内订阅/体验。
- 服务端真相源 `shop/orders/licenses.json`（**绝不提交 git**，线上在 `/var/www/radiolist/orders/`）；测试订单/码核账完记得清空。
- 字幕本身必须联网（Worker 实时转写）；App 缓存到期时间，短期断网不影响解锁判定。
- 改商品时长/价格：改 `packs.json` 的 `license_hours` / `price_cny` → 重跑 `/usr/bin/python3 scripts/build-all-packs.py`（会保留 license 商品的自定义价格，不再用台数定价覆盖）。
- App 侧脚本：`rw-iap.js`（原生桥）、`rw-license.js`（双路径权益）、`subtitle-client.js`（寰宇听风移植）、`rw-subtitle.js`（双版本 UI），改后 `npx cap copy ios`。

## 2. 线上部署（radioworkshop.ccbreeze.cloud）

### 2.1 服务器侧（与 breezeradio 同机或新机，跑 Node）

```bash
# 部署代码到服务器某目录，例如 /var/www/radiolist
sudo git clone <repo> /var/www/radiolist
cd /var/www/radiolist
/usr/bin/python3 scripts/build-packs.py          # 生成 packages/ + catalog.json
# 用 pm2 / systemd / node 常驻：
GATEWAY=manual nohup node shop/server/server.js 8090 >/var/log/radiolist.log 2>&1 &
# 生产建议包一层 pm2 或写 systemd unit（见下）
```

systemd 示例 `/etc/systemd/system/radiolist.service`：
```ini
[Unit]
Description=RadioWorkshop Pack Shop
After=network.target

[Service]
WorkingDirectory=/var/www/radiolist
Environment=GATEWAY=manual
ExecStart=/usr/bin/node shop/server/server.js 8090
Restart=on-failure

[Install]
WantedBy=multi-user.target
```
```bash
sudo systemctl enable --now radiolist
```

### 2.2 nginx 反代 + HTTPS

域名 `radioworkshop.ccbreeze.cloud` 的 A/CNAME 指向服务器后，配 nginx：
```nginx
server {
    listen 443 ssl http2;
    server_name radioworkshop.ccbreeze.cloud;
    ssl_certificate     /path/to/fullchain.pem;
    ssl_certificate_key /path/to/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8090;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto https;
    }
}
```
> 若 `ccbreeze.cloud` 主站已有证书可用泛域名证书；没有就单独给 `radiolist.` 申请（Let's Encrypt：`certbot -d radioworkshop.ccbreeze.cloud`）。

### 2.3 前端跨域（若商店与 App 非同源）

商店前端 `shop/web/shop.js` 顶部 `var API = ''`（同源）。线上部署后一般同源无需改；若前后端分离，把它设为 `https://radioworkshop.ccbreeze.cloud`。

### 2.4 线上实况（2026-11-30 已上线，与 §2 模板的偏差）

> 以下为**当前生产实际状态**（源站 `<SERVER_IP>`，与 breezeradio 同机）。§2.1/2.2 是通用模板；这里记录偏差，改服务时以此为准。

| 项 | 实际值 | 说明 |
|---|---|---|
| 部署目录 | `/var/www/radiolist` | 仅放**运行态**：`server/{server,gateway}.js`、`web/`、`packages/*`、`catalog.json`；构建态（`packs.json`/`master`/`build-packs.py`）不上线，改包在本机 build 后只传 `packages/` + `catalog.json` |
| 服务端口 | `127.0.0.1:8102` | **不是模板的 8090**——源站 8090 已被 python 占用，故改 8102 |
| 网关 | `GATEWAY=wechat` | 个人收款码 + 人工核账（§3.1） |
| 进程守护 | systemd `radiolist.service` | `User=ubuntu`、`Restart=on-failure`、开机自启；**不用** nohup |
| nginx | vhost `radioworkshop.ccbreeze.cloud`：80→301 443，443 代理 8102 | `/etc/nginx/sites-available/radioworkshop.ccbreeze.cloud`（软链到 sites-enabled） |
| TLS | Let's Encrypt 独立证书 `radioworkshop.ccbreeze.cloud` | `certbot certonly --nginx`（http-01，Cloudflare 放行 acme-challenge），443 已指向该证书 |
| 域名 | Cloudflare → `<SERVER_IP>` | 上线前 radiolist 被源站某 vhost 落到 FastAPI:8100 返回 `{"detail":"Not Found"}`；新增专属 vhost 后接管 |

**全链路已实测通过**：HTTPS 首页 200 / wechat 付费下单 pending / 卖家 confirm→paid→下载 / 错口令 confirm=401。

**2026-11-30 22:45 已上线 179 包大目录**：本机 `/usr/bin/python3 scripts/build-all-packs.py` 切包 → 打包 `catalog.json + packages/* + web/{3} + server/{2}`（5.5MB tgz）→ SFTP 上传 → tar 覆盖（先 `sudo cp -a` 备份到 `/var/www/radiolist.bak.20261130-224447`）→ `sudo systemctl restart radiolist`。线上核对：catalog 179 包（国家 105/语言 31/场景 11/内容 11/音乐 8/洲 6/原有 7）、packages 356 文件；关键文件 md5 与本地全一致；免费包下载 30 台、tile-chill 499 台、country-us 500 台、字幕包强制 JSON（6 cues / 5 cues）；付费包 pending → 错口令 401 → 正确口令放行 → 下载正常。测试订单已清空（`orders/orders.json` 复位 `[]`）。本机 Chrome 出网超时（curl 200，属本机环境问题），前端渲染由本地 8091 冒烟 + 文件 md5 双重确认，非线上故障。

**2026-12-01 00:00 移动端 + 购物车版上线**：只传 `web/{index.html,styles.css,shop.js}` + `server/{server.js,gateway.js}` + `catalog.json`（包文件未变），备份 `/var/www/radiolist.bak.<时间戳>` → `sudo systemctl restart radiolist`。线上核对：HTTPS 首页 200 / catalog 181 包且 181 个都有 group / 6 个文件 md5 与本地一致 / 免费包批量单一次签发 1 个下载 + 1 个激活码 / 下载正文正确 / 测试订单已清理。本地 Playwright 手机视口（390×844）全流程 PASS，零 JS 错误。

#### 日常操作（两件）

1. **放收款码（买家才能付款）**：把真实微信收款码图片传到
   `/var/www/radiolist/web/wechat-pay-qr.png`（本机对应 `shop/web/wechat-pay-qr.png`，SFTP 上传即可；不入库）。没放时买家看到「请放置收款码」提示。

2. **卖家核账放行**：买家扫码付后，在微信里逐笔核对「金额=包价」，再调确认接口解锁下载：
   ```bash
   curl -X POST https://radioworkshop.ccbreeze.cloud/api/order/confirm \
     -H 'Content-Type: application/json' \
     -d '{"orderId":"<买家订单号>","token":"<核账口令>"}'
   ```
   - **核账口令不在本文档**（是密钥）：它写在 `/etc/systemd/system/radiolist.service` 的 `Environment=RW_ADMIN_TOKEN=` 行。改口令：编辑该 unit → `sudo systemctl daemon-reload && sudo systemctl restart radiolist`。
   - 错/缺口令会被 401/503 拦，买家无法自助解锁。

#### 改包 / 改代码后上线

```bash
# 本机：改了 packs.json / master 后，重新生成
cd /Users/mac/radio-workshop && /usr/bin/python3 scripts/build-all-packs.py   # 179 个切分包
# SFTP 上传到源站 /var/www/radiolist/：packages/* + catalog.json（改了前端/服务再传 web/ 或 server/）
# ⚠️ macOS 自带 tar 会写入 ._* AppleDouble 元数据，打包务必加 --exclude='._*'，否则线上多出几百个垃圾文件：
#   tar czf /tmp/rw-deploy.tgz -C shop --exclude='._*' catalog.json packages web/ server/
# 只改 m3u8 格式时不必传 json（json 未变）：用 --files-from 只列 *.m3u8 + catalog.json 即可，9MB 而非 130MB
# 静态文件由 server.js 实时读盘，改前端/web 文件无需重启；改了 server/ 才需：
sudo systemctl restart radiolist
```

**静态包文件不裸公开**：`/packages/*` 不走静态路由（404 属正常），必须经 `/download/<token>` 签发下载。校验线上包内容用 `ssh md5sum` 与本地比对，别用 curl 直接拉。

#### 线上目录边界（2026-12-06 事故后明确）

服务器 `/var/www/radiolist/` 下三个目录职责严格分离，**不要交叉覆盖**：

| 目录 | 谁在用 | 内容 | 更新方式 |
|---|---|---|---|
| `web/` | nginx 反代到 8102，根路径 `/` | **只有商店**：index.html / shop.js / styles.css / sw.js / app-version.json / 收款码 / 图标 / APK + 历史 APK 备份 | `scripts/deploy-rw-web.sh` |
| `app-web/` | nginx `location /app/` | App 远程 web（= 仓库 `www/`） | 打包后解压，**不要传 `app-version.json`**（线上版本号与已发 APK 绑定） |
| `packages/` | server.js 签发下载 | 179 个电台包 | `build-all-packs.py` 后按需传 |
| `_archive/` | 无（不对外） | 历史备份 tgz | 只增不删 |

**事故复盘**：`web/` 曾同时堆放 App 的 PWA 文件（`app.js`、`station-*.js`、`engine/`、App 版 `styles.css` 388KB）。一次以绝对路径打包 App 时把 `web/styles.css` 覆盖成 App 版 → 商店页结构正常但零样式，看起来像「网站被删/回滚到旧版」。已于 12-06 清理：`web/` 由 121MB / 98 文件收敛到 5.9MB / 14 文件，残留打包进 `_archive/web-appleftovers-20261206.tgz`。

**Service Worker 红线**：根作用域 `/sw.js` 现为「自毁 SW」，负责清掉访客浏览器里 PWA 时期残留的旧 App SW 与 `rw-*` 缓存。**商店自身不注册 SW**；`/app/` 的 SW 由 `app-web/sw.js` 单独管（作用域 `/app/`），两者不可混用。若有人把 App 的 sw.js 放回根路径，商店页会被缓存的 App 页面顶掉。

#### 明暗双主题（2026-12-06 新增）

前端支持两套配色，用同一组 CSS 变量切换，**所有颜色必须走令牌，禁止写死**：

| 机制 | 实现 |
|---|---|
| 默认 | 暗色（`:root`） |
| 跟随系统 | `@media (prefers-color-scheme: light)` 覆盖 `:root` |
| 手动切换 | `:root[data-theme="light"|"dark"]`，点顶部 🌙/☀️ 按钮，存 `localStorage['rw-theme']` |
| 防闪 | `index.html` 的 `<head>` 内联脚本在 `styles.css` **之前**读 localStorage 套 `data-theme` |
| 顶栏配色 | 切换时同步更新 `meta[name=theme-color]` |

令牌清单：`bg / card / card2 / line / line-strong / text / dim / accent / accent-ink / ok / warn / surface / scrim / shadow / hero-1 / hero-2 / ok-tint / ok-tint-soft`。

对比度基线（`node scripts/verify-shop-contrast.cjs`，46 项全过）：

| 令牌 | 暗色 | 浅色 | 最差对比度（按 card2） |
|---|---|---|---|
| text | `#f2f4f9` | `#14171d` | 暗 13.9 / 浅 15.7 |
| dim（次要字，11–13px 大量使用） | `#c2c9d6` | `#4d5563` | 暗 8.9 / 浅 6.6 |
| accent | `#7cb6ff` | `#0a58c9` | 暗 7.4 / 浅 5.7 |
| ok | `#4ade9b` | `#0a6f45` | 暗 9.1 / 浅 5.5 |
| warn | `#ffb340` | `#9a5300` | 暗 8.7 / 浅 5.1 |

改配色后必须跑 `verify-shop-contrast.cjs`；脚本会同时检查两套主题的「文字 × bg/card/card2」全组合，并断言没有硬编码 `#fff` 文字（二维码白底除外，扫码需要纯白）。

旧版对比度问题（已修）：`--dim` 仅 `#9aa0ad`（对 card2 只有 5.77，11–13px 小字发灰）、`--line` `#2a2e37`（1.24，卡片边框几乎看不见）、`.pricing-note` 用 `rgba(255,255,255,.04)` 几乎看不出块、`.arrow` 用 `--line` 导致箭头极淡。

**部署后自检（三条）**：

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://radioworkshop.ccbreeze.cloud/          # 200，且 /styles.css 约 15.9KB（不是 388KB）
ssh ... "grep -c cart-bar /var/www/radiolist/web/styles.css"                            # >0 才是商店样式
ssh ... "grep -c app-container /var/www/radiolist/web/styles.css"                        # =0（出现说明又被 App 样式覆盖）
```

#### 版本清单一致性（2026-12-06 修正）

`app-version.json` 有**三份**，必须同值，否则 App 更新提示误判：

| 位置 | 谁读它 |
|---|---|
| 仓库 `www/app-version.json` | 打进 APK 的基线（`/app/` 部署源） |
| 服务器 `app-web/app-version.json`（`/app/app-version.json`） | App 内 `settings.js` 的 `fetch('/app-version.json')` 相对路径解析到这里 |
| 服务器 `web/app-version.json`（根 `/app-version.json`） | App 内 `fetch(getUpdateHost() + '/app-version.json')` —— **`getUpdateHost()` 返回域名本身、不带 `/app`，所以更新检查实际读的是根路径这一份** |

判断"要不要更新 APK"的优先级（`www/settings.js`）：`apkCode` → `apkUrl` 的 `?v=` → `versionCode` 兜底。因此 `apkCode` 必须等于**实际放在 `web/` 的那个 APK 的 versionCode**。

当前基线（2026-12-06）：**v29 / versionCode 27 / 0.18.8 / apkCode 27 / `?v=27`**。之前根路径那份残留 v31/apkCode 22，与实际分发的 apkCode 27 不符——会让已装 27 的用户被误判为"已最新"而错过更新，反之也可能弹假更新。已统一。

改版本时三步一起改：`www/app-version.json` → 传到 `app-web/` 与 `web/` → 确认三处 md5 相同。

**历史 APK 备份**：`web/radioworkshop-release.apk.bak*` 共 21 个（约 111MB），是历次出包的兜底副本，**按用户要求保留**，勿清理。它们与 `radioworkshop-release.apk` 同目录，因此也能被公网直接下载（`/radioworkshop-release.apk.bak.2026...`）；如需收敛体积或阻止裸下载，移到 `_archive/` 或加 nginx `location ~ \.bak` 拒绝规则。

## 3. 接入真实支付

### 3.1 微信个人收款码（当前已实现，国内首发）

`GATEWAY=wechat` + 个人/小微商家微信收款码，**人工核账**模型：

1. 把你的**微信收款码图片**放到 `shop/web/wechat-pay-qr.png`（前端展示；没放时买家看到「请放置收款码」提示）。
2. 买家把多个包加入购物车 → 点「统一结账」→ 后端建**一个** `pending` 订单（金额=购物车总额），前端展示收款码 + 订单号，每 5s 轮询 `/api/order/status`；也可上传付款截图走 OCR 自动核账。
3. 你在微信里核到账后，调 `/api/order/confirm`（带 `RW_ADMIN_TOKEN` 口令）放行 → 买家页自动解锁**全部**下载/激活码。
4. 免费包（¥0）或全单 0 元走 wechat 网关直接签发，无需扫码。

```bash
GATEWAY=wechat RW_ADMIN_TOKEN=<你的口令> node shop/server/server.js 8090
# 卖家核账（命令行/脚本）：
curl -X POST http://localhost:8090/api/order/confirm \
  -H 'Content-Type: application/json' \
  -d '{"orderId":"<买家订单号>","token":"<你的口令>"}'
```

**安全边界**：
- `confirm` 必须带 `RW_ADMIN_TOKEN`，否则 503；`/api/order/confirm` 无口令请求会被 401 拒，**买家无法自助解锁**。
- 个人收款码无官方查单 API，到账靠人工核对，务必在微信里逐笔核对「金额 = **购物车总额** + 订单对应」再 confirm，防漏收/错收。
- 若以后升级「微信商户号 + 支付 API」（扫码下单 + 回调自动核账），只需把 `gateway.js` 的 `orderBatch()` 里 wechat 分支换成商户下单 + webhook 验签后 `fulfill()`，**前端流程不变**。

### 3.2 其他网关占位

`gateway.js` 另留 `stripe` / `alipay` 占位，配置后在 `orderBatch()` 里写实对应分支 + `GATEWAY` 切过去：

| 网关 | 需要的凭据（放 `.env`，别入库） | 实现要点 |
|---|---|---|
| `stripe`（国际卡） | `STRIPE_SECRET_KEY` + 每包一个 `price_id` | 建 Payment Link/Checkout，webhook 校验支付成功 → 才签发 `downloadUrl` |
| `wechat`（商户号） | 商户号 + API 证书 | JSAPI/扫码下单 + 支付回调验签通过 → 自动签发下载（升级 3.1 用） |
| `alipay`（支付宝） | 应用公钥/私钥 | 当面付/手机网站支付 + 回调验签 → 签发下载 |

**关键点**：manual 是「下单即发」，任何真实网关必须**先验款、后签发 `downloadUrl`**（webhook/人工核账校验订单金额与状态），否则等于免费白送包。

## 4. 合规红线（部署后别破，源自 BUSINESS-LEGAL §2/§4）

- App 内**只有字幕 IAP 这一处支付入口**（月卡 + 1 小时体验 + 恢复购买），都走 StoreKit；「我的」页不显示激活码输入框、不放官网链接、不引导站外支付。数据类型包仍在官网卖，App 只做通用导入。
- 不做跨地域 targeting（不"按用户在 X 国推 X 国外台"）。
- takedown：权利人投诉 → 官网下架对应包（从 `packages/` + `catalog.json` 移除 + `build-packs` 里删该包）+ App 端标记移除，24h 响应。
- 台目标注「来自电台自身公开端点，非托管」（已写进 m3u8 注释行 + 商店页脚）。

## 5. 常用命令

```bash
/usr/bin/python3 scripts/build-packs.py            # 重新生成包 + catalog（改了 packs.json / master 后）
GATEWAY=manual node shop/server/server.js 8090     # 本地跑商店（下单即发，演示/兜底）
GATEWAY=wechat RW_ADMIN_TOKEN=<口令> node shop/server/server.js 8090   # 微信收款码 + 人工核账
curl -X POST :8090/api/order/confirm -H 'Content-Type: application/json' -d '{"orderId":"<单号>","token":"<口令>"}'
```
