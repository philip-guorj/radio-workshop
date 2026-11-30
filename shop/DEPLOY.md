# 电台工坊 · 官网商店部署（radiolist.ccbreeze.cloud）

> Route A 另一半：官网卖「电台信息类型包」，用户在浏览器买 → 下载 m3u/json → **手动导入** App。
> App 内零付费入口；支付与发货全在 App 外，与 App 代码解耦（见 `docs/BUSINESS-LEGAL.md`）。

## 0. 目录与产物

```
shop/
  packs.json        包目录 + 选台规则（select.any_tag / lang / limit / price，支持每包独立 master）
  catalog.json      build-packs 生成的商店目录（含各包台数，前端读它）
  master/*.json     master 池（寰宇听风离线导出文件，非连库；rw-200.json + 华语 rw-zh.json）
  packages/*.m3u8|json   build-packs 生成的可下载包文件
  web/              商店前端（index.html / shop.js / styles.css + wechat-pay-qr.png 收款码占位）
  server/
    server.js       零依赖 Node 服务端（静态 + /api + /download + 订单轮询/核账）
    gateway.js      可插拔支付网关（manual 默认 / wechat 收款码已实现 / stripe / alipay 占位）
  orders/           订单 + 一次性下载 token（.gitignore，不入库）
  DEPLOY.md         本文
```

当前包目录（5 个）：free-experience（体验 ¥0）/ news-talk（¥18）/ classical-jazz（¥22）/ pop-rock（¥28）/ chinese-mandarin（华语 ¥26，500 台，出自 `master/rw-zh.json`）。

环境变量（`server.js`）：`GATEWAY`（manual|wechat|stripe|alipay）、`RW_ADMIN_TOKEN`（wechat 人工核账口令）、`PORT`。

## 1. 本机全流程（零依赖，可立即验证）

```bash
cd /Users/mac/radio-workshop
# ① 生成包文件 + catalog（master 池已就绪 shop/master/rw-200.json）
/usr/bin/python3 scripts/build-packs.py
# ② 起商店（默认 GATEWAY=manual，零外部依赖即可 逛→下单→签发→下载→App 导入）
GATEWAY=manual node shop/server/server.js 8090
# 开 http://localhost:8090/
```

手动验收（对齐 M3）：
- `GET /api/catalog` → 4 个包
- 免费包（free-experience）：点「免费下载」→ 拿到 `/download/<token>` → 下 m3u8/json
- 付费包：manual 网关下也能拿到链接（演示用）；真实收款见 §3
- 下下的文件丢进电台工坊 App「导入清单」→ 进库可播 ✅

## 2. 线上部署（radiolist.ccbreeze.cloud）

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

域名 `radiolist.ccbreeze.cloud` 的 A/CNAME 指向服务器后，配 nginx：
```nginx
server {
    listen 443 ssl http2;
    server_name radiolist.ccbreeze.cloud;
    ssl_certificate     /path/to/fullchain.pem;
    ssl_certificate_key /path/to/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8090;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto https;
    }
}
```
> 若 `ccbreeze.cloud` 主站已有证书可用泛域名证书；没有就单独给 `radiolist.` 申请（Let's Encrypt：`certbot -d radiolist.ccbreeze.cloud`）。

### 2.3 前端跨域（若商店与 App 非同源）

商店前端 `shop/web/shop.js` 顶部 `var API = ''`（同源）。线上部署后一般同源无需改；若前后端分离，把它设为 `https://radiolist.ccbreeze.cloud`。

### 2.4 线上实况（2026-11-30 已上线，与 §2 模板的偏差）

> 以下为**当前生产实际状态**（源站 `<SERVER_IP>`，与 breezeradio 同机）。§2.1/2.2 是通用模板；这里记录偏差，改服务时以此为准。

| 项 | 实际值 | 说明 |
|---|---|---|
| 部署目录 | `/var/www/radiolist` | 仅放**运行态**：`server/{server,gateway}.js`、`web/`、`packages/*`、`catalog.json`；构建态（`packs.json`/`master`/`build-packs.py`）不上线，改包在本机 build 后只传 `packages/` + `catalog.json` |
| 服务端口 | `127.0.0.1:8102` | **不是模板的 8090**——源站 8090 已被 python 占用，故改 8102 |
| 网关 | `GATEWAY=wechat` | 个人收款码 + 人工核账（§3.1） |
| 进程守护 | systemd `radiolist.service` | `User=ubuntu`、`Restart=on-failure`、开机自启；**不用** nohup |
| nginx | vhost `radiolist.ccbreeze.cloud`：80→301 443，443 代理 8102 | `/etc/nginx/sites-available/radiolist.ccbreeze.cloud`（软链到 sites-enabled） |
| TLS | Let's Encrypt 独立证书 `radiolist.ccbreeze.cloud` | `certbot certonly --nginx`（http-01，Cloudflare 放行 acme-challenge），443 已指向该证书 |
| 域名 | Cloudflare → `<SERVER_IP>` | 上线前 radiolist 被源站某 vhost 落到 FastAPI:8100 返回 `{"detail":"Not Found"}`；新增专属 vhost 后接管 |

**全链路已实测通过**：HTTPS 首页 200 / catalog 5 包 / wechat 付费下单 pending / 卖家 confirm→paid→下载华语 m3u8 / 错口令 confirm=401。

#### 日常操作（两件）

1. **放收款码（买家才能付款）**：把真实微信收款码图片传到
   `/var/www/radiolist/web/wechat-pay-qr.png`（本机对应 `shop/web/wechat-pay-qr.png`，SFTP 上传即可；不入库）。没放时买家看到「请放置收款码」提示。

2. **卖家核账放行**：买家扫码付后，在微信里逐笔核对「金额=包价」，再调确认接口解锁下载：
   ```bash
   curl -X POST https://radiolist.ccbreeze.cloud/api/order/confirm \
     -H 'Content-Type: application/json' \
     -d '{"orderId":"<买家订单号>","token":"<核账口令>"}'
   ```
   - **核账口令不在本文档**（是密钥）：它写在 `/etc/systemd/system/radiolist.service` 的 `Environment=RW_ADMIN_TOKEN=` 行。改口令：编辑该 unit → `sudo systemctl daemon-reload && sudo systemctl restart radiolist`。
   - 错/缺口令会被 401/503 拦，买家无法自助解锁。

#### 改包 / 改代码后上线

```bash
# 本机：改了 packs.json / master 后，重新生成
cd /Users/mac/radio-workshop && /usr/bin/python3 scripts/build-packs.py
# SFTP 上传到源站 /var/www/radiolist/：packages/* + catalog.json（改了前端/服务再传 web/ 或 server/）
# 重启服务：
sudo systemctl restart radiolist
```

## 3. 接入真实支付

### 3.1 微信个人收款码（当前已实现，国内首发）

`GATEWAY=wechat` + 个人/小微商家微信收款码，**人工核账**模型：

1. 把你的**微信收款码图片**放到 `shop/web/wechat-pay-qr.png`（前端展示；没放时买家看到「请放置收款码」提示）。
2. 买家点「购买」→ 后端下单为 `pending`，前端展示收款码 + 订单号，并每 5s 轮询 `/api/order/status`。
3. 你在微信里核到账后，调 `/api/order/confirm`（带 `RW_ADMIN_TOKEN` 口令）放行 → 买家页自动解锁下载。
4. 免费包（¥0）走 wechat 网关直接签发，无需扫码。

```bash
GATEWAY=wechat RW_ADMIN_TOKEN=<你的口令> node shop/server/server.js 8090
# 卖家核账（命令行/脚本）：
curl -X POST http://localhost:8090/api/order/confirm \
  -H 'Content-Type: application/json' \
  -d '{"orderId":"<买家订单号>","token":"<你的口令>"}'
```

**安全边界**：
- `confirm` 必须带 `RW_ADMIN_TOKEN`，否则 503；`/api/order/confirm` 无口令请求会被 401 拒，**买家无法自助解锁**。
- 个人收款码无官方查单 API，到账靠人工核对，务必在微信里逐笔核对「金额 = 包价 + 订单对应」再 confirm，防漏收/错收。
- 若以后升级「微信商户号 + 支付 API」（扫码下单 + 回调自动核账），只需把 `gateway.js` 的 `wechat.createOrder` 换成商户下单、把 `confirm` 换成 webhook 校验，**前端流程不变**。

### 3.2 其他网关占位

`gateway.js` 另留 `stripe` / `alipay` 占位，配置后把对应 `createOrder` 写实 + `GATEWAY` 切过去：

| 网关 | 需要的凭据（放 `.env`，别入库） | 实现要点 |
|---|---|---|
| `stripe`（国际卡） | `STRIPE_SECRET_KEY` + 每包一个 `price_id` | 建 Payment Link/Checkout，webhook 校验支付成功 → 才签发 `downloadUrl` |
| `wechat`（商户号） | 商户号 + API 证书 | JSAPI/扫码下单 + 支付回调验签通过 → 自动签发下载（升级 3.1 用） |
| `alipay`（支付宝） | 应用公钥/私钥 | 当面付/手机网站支付 + 回调验签 → 签发下载 |

**关键点**：manual 是「下单即发」，任何真实网关必须**先验款、后签发 `downloadUrl`**（webhook/人工核账校验订单金额与状态），否则等于免费白送包。

## 4. 合规红线（部署后别破，源自 BUSINESS-LEGAL §2/§4）

- App 内仍**零付费入口、零"购买/解锁/VIP"字样**——本商店是 App 外的官网，App 不引用它。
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
