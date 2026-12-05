#!/usr/bin/env node
/**
 * 电台工坊 · 官网商店 server（零依赖，Node 内置 http）
 *
 * 静态：shop/web/*（商店前端） + shop/packages/*（包文件，仅经 /download 签发，不裸公开）
 * API：
 *   GET  /api/catalog    → catalog.json（包目录，含台数/价格/格式）
 *   POST /api/checkout  { packIds:[...], payer? } → 购物车批量下单（兼容单包 packId）
 *                       返回 { orderId, status, downloads:[{packId,url}], licenseCodes:[{packId,code}] }
 *   POST /api/license/activate { code, deviceId } → 激活/查询字幕码（首次激活开始计时）
 *   GET  /api/license/status?code=&deviceId= → 只读字幕码状态
 *   GET  /download/<token>?fmt=json|m3u8 → 一次性下载对应包文件（按订单 dlToken 鉴权）
 *   GET  /download-all/<token>?fmt=json|m3u8 → 合并包：订单内所有电台包合成一个文件（按流地址去重）
 *
 * 启动：node shop/server/server.js [port]   （默认 8090）
 * 网关：GATEWAY=manual|stripe|wechat|alipay（默认 manual，零外部依赖跑通全流程）
 */
'use strict';
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const gateway = require('./gateway');
const license = require('./license');

const SHOP = path.join(__dirname, '..');
const WEB = path.join(SHOP, 'web');
const PACKAGES = path.join(SHOP, 'packages');
const CATALOG = path.join(SHOP, 'catalog.json');
const ORDERS = path.join(SHOP, 'orders', 'orders.json');
const PORT = parseInt(process.argv[2] || process.env.PORT || '8090', 10);
const GATEWAY = process.env.GATEWAY || 'manual';
// 卖家核账口令（wechat 个人收款码场景）：confirm 端点必须携带，防买家自助解锁
const ADMIN_TOKEN = process.env.RW_ADMIN_TOKEN || '';
// 付款凭证 OCR 自动核账（复用同机「寰宇听风」的视觉模型）：
//   RW_OCR_ENDPOINT   目标 FastAPI 的 /api/v1/ocr/payment-proof 完整地址（默认 127.0.0.1:8100 内网）
//   RW_OCR_KEY        转发时带 X-OCR-Key（对应寰宇听风 BR_OCR_SHARED_KEY，未配则不带头）
//   RW_WX_PAYEE       收款人姓名，OCR 出的 payee 做软匹配（默认「老非」）
const OCR_ENDPOINT = process.env.RW_OCR_ENDPOINT || 'http://127.0.0.1:8100/api/v1/ocr/payment-proof';
const OCR_KEY = process.env.RW_OCR_KEY || '';
const WX_PAYEE = process.env.RW_WX_PAYEE || '老非';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.m3u8': 'application/vnd.apple.mpegurl; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

function loadCatalog() {
  try { return JSON.parse(fs.readFileSync(CATALOG, 'utf-8')); } catch (e) { return { packs: [] }; }
}
function findPack(id) { return loadCatalog().packs.find(p => p.id === id); }
function loadOrders() {
  try { return JSON.parse(fs.readFileSync(ORDERS, 'utf-8')); } catch (e) { return []; }
}
function saveOrders(list) {
  fs.mkdirSync(path.dirname(ORDERS), { recursive: true });
  fs.writeFileSync(ORDERS, JSON.stringify(list, null, 2));
}
// 读原始 body（不解析 JSON，用于接收买家上传的截图）
function readRawBody(req, limit) {
  limit = limit || 10 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    const chunks = [];
    let len = 0;
    req.on('data', c => {
      len += c.length;
      if (len > limit) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
// 转发给同机「寰宇听风」的纯 OCR 端点（127.0.0.1:8100，零公网暴露），识别支付截图
function callOcr(imageBuf, ct) {
  const u = new URL(OCR_ENDPOINT);
  const isHttps = u.protocol === 'https:';
  const lib = isHttps ? https : http;
  const headers = { 'Content-Type': ct || 'application/octet-stream', 'Content-Length': imageBuf.length };
  if (OCR_KEY) headers['X-OCR-Key'] = OCR_KEY;
  return new Promise((resolve, reject) => {
    const req = lib.request({
      host: u.hostname, port: u.port || (isHttps ? 443 : 80),
      path: u.pathname, method: 'POST', headers, timeout: 60000,
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        let body = '';
        try { body = Buffer.concat(chunks).toString('utf8'); } catch (e) {}
        if (res.statusCode >= 200 && res.statusCode < 300) {
          try { resolve(JSON.parse(body)); } catch (e) { reject(new Error('OCR 返回非 JSON')); }
        } else {
          reject(new Error('OCR 端点返回 ' + res.statusCode + '：' + body.slice(0, 200)));
        }
      });
    });
    req.on('timeout', () => { req.destroy(new Error('OCR 调用超时(60s)')); });
    req.on('error', reject);
    req.write(imageBuf);
    req.end();
  });
}

function sendJSON(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve) => {
    let d = '';
    req.on('data', c => d += c);
    req.on('end', () => { try { resolve(d ? JSON.parse(d) : {}); } catch (e) { resolve({}); } });
  });
}

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;

  // ── API ──
  if (p === '/api/catalog' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify({ gateway: GATEWAY, catalog: loadCatalog() }));
  }

  if (p === '/api/checkout' && req.method === 'POST') {
    const body = await readBody(req);
    // 支持购物车批量结算：packIds[]；同时兼容单包 packId
    const ids = Array.isArray(body.packIds) && body.packIds.length
      ? body.packIds : (body.packId ? [body.packId] : []);
    const packs = ids.map(id => findPack(id));
    if (!packs.length || packs.some(x => !x)) {
      return sendJSON(res, 404, { error: 'unknown pack(s): ' + JSON.stringify(ids) });
    }
    const result = gateway.orderBatch(packs, body.payer, GATEWAY);
    return sendJSON(res, 200, { packIds: ids, packId: ids[0], gateway: GATEWAY, ...result });
  }

  // 买家轮询订单状态（pending → 卖家核到账后变 paid 并带 downloadUrl）
  if (p === '/api/order/status' && req.method === 'GET') {
    const orderId = u.searchParams.get('orderId') || '';
    const s = gateway.status(orderId, GATEWAY);
    return sendJSON(res, s.found ? 200 : 404, s);
  }

  // 卖家核账（个人收款码：核到账后放行）；必须带 ADMIN_TOKEN 才允许，防买家自助解锁
  if (p === '/api/order/confirm' && req.method === 'POST') {
    if (!ADMIN_TOKEN) {
      return sendJSON(res, 503, {
        found: false,
        error: '卖家核账需配置环境变量 RW_ADMIN_TOKEN（口令），未配置时禁止 confirm。',
      });
    }
    const body = await readBody(req);
    if (body.token !== ADMIN_TOKEN) return sendJSON(res, 401, { found: false, error: 'admin token mismatch' });
    const c = gateway.confirm(body.orderId, GATEWAY);
    if (!c.found) return sendJSON(res, 404, c);
    return sendJSON(res, 200, c);
  }

  // 买家上传付款凭证 → 复用同机「寰宇听风」OCR 识别 → 自动核账放权（或转人工）
  // POST /api/order/proof?orderId=RW…   body: 原始图片二进制
  if (p === '/api/order/proof' && req.method === 'POST') {
    const orderId = u.searchParams.get('orderId') || '';
    const img = await readRawBody(req);
    const ct = String(req.headers['content-type'] || 'application/octet-stream');
    if (!img.length) return sendJSON(res, 400, { ok: false, note: '未收到图片' });

    const list = loadOrders();
    const rec = list.find(o => o.orderId === orderId);
    if (!rec) return sendJSON(res, 404, { ok: false, note: '订单不存在：' + orderId });
    if (rec.status === 'paid') {
      // 已解锁：幂等返回，买家刷新即可下载
      return sendJSON(res, 200, {
        ok: true, unlocked: true, auto: false,
        note: '订单已解锁',
        downloads: rec.downloads || [],
        licenseCodes: rec.licenses || [],
        downloadUrl: rec.dlToken ? '/download/' + rec.dlToken : null,
        licenseCode: rec.licenseCode || null,
        bundleUrl: rec.bundleToken ? '/download-all/' + rec.bundleToken : null,
      });
    }

    let auto = false, reviewNote = '', proof = null, ocrNo = '';
    try {
      const r = await callOcr(img, ct);
      proof = r && r.proof ? r.proof : {};
      const amount = proof.amount;
      const statusTxt = String(proof.status || '');
      const payee = String(proof.payee || '');
      ocrNo = String(proof.transfer_no || '').trim();
      // 批量订单按「总金额」核账：一张截图付的是购物车总额，不是单个包价
      const pack = findPack(rec.pack) || {};
      const price = rec.amount_cny != null ? Number(rec.amount_cny) : Number(pack.price_cny || 0);
      // 硬条件：OCR 金额 ≈ 包价 且 状态含「成功」
      const amountOk = (amount != null && amount !== '') && Math.abs(Number(amount) - Number(price)) <= 0.01;
      const successOk = statusTxt.indexOf('成功') !== -1;
      // 软线索：收款人（不匹配不拦截自动放权，只记录给卖家对账）
      const payeeOk = !!(payee && (WX_PAYEE.indexOf(payee) !== -1 || payee.indexOf(WX_PAYEE) !== -1));
      // transfer_no 去重防重放：这张凭证的单号若已被「其它订单」用过，拒绝（同一张截图只能解锁一单）
      if (ocrNo && list.some(o => o.orderId !== orderId && o.proof_transfer_no === ocrNo)) {
        rec.proof_ocr = proof;
        rec.proof_at = new Date().toISOString();
        rec.proof_review = 'rejected';
        rec.proof_note = 'transfer_no_replay';
        saveOrders(list);
        return sendJSON(res, 409, { ok: false, note: '该转账凭证已用于其它订单，请联系卖家' });
      }
      if (amountOk && successOk) {
        auto = true; // 命中 → 自动放权
        if (!payeeOk) reviewNote = 'payee_mismatch:' + payee;
      } else {
        reviewNote = 'amount:' + amount + ' status:' + statusTxt + (payee ? ' payee:' + payee : '');
      }
    } catch (e) {
      reviewNote = 'ocr_failed:' + e.message;
      auto = false;
    }

    // 记账：把识别结果与单号写回订单（去重 + 后台对账线索）
    rec.proof_ocr = proof || null;
    if (ocrNo) rec.proof_transfer_no = ocrNo;
    rec.proof_at = new Date().toISOString();
    rec.proof_review = auto ? 'auto' : 'pending';
    rec.proof_note = reviewNote || null;

    if (auto) {
      const c = gateway.confirm(orderId, GATEWAY); // 自动放权（confirm 内部 load/save，status→paid 落盘）
      // confirm 内部重新 load 了一份订单并写入 paid，其 list 不含本端点新加的 proof 字段；
      // 必须 reload 最新记录补记后再落盘，否则用旧 list（status 仍 pending）会覆盖掉 confirm 的 paid。
      const fresh = loadOrders();
      const frescrec = fresh.find(o => o.orderId === orderId);
      if (frescrec) {
        frescrec.proof_ocr = proof || null;
        if (ocrNo) frescrec.proof_transfer_no = ocrNo;
        frescrec.proof_at = new Date().toISOString();
        frescrec.proof_review = 'auto';
        frescrec.proof_note = reviewNote || null;
        saveOrders(fresh);
      }
      return sendJSON(res, 200, {
        ok: true, unlocked: true, auto: true,
        note: '已自动核账，解锁成功。' + (reviewNote ? '（提示：' + reviewNote + '）' : ''),
        downloads: c.downloads || [],
        licenseCodes: c.licenseCodes || [],
        downloadUrl: c.downloadUrl || null,
        licenseCode: c.licenseCode || null,
        bundleUrl: c.bundleUrl || null,
      });
    }

    saveOrders(list); // 非自动：原 list 的 rec（status 仍 pending）补识别字段后落盘
    return sendJSON(res, 200, {
      ok: true, unlocked: false, auto: false,
      note: '凭证已提交，卖家核对后自动解锁。' + (reviewNote ? '（' + reviewNote + '）' : ''),
    });
  }

  // ── 字幕激活码（App 侧「我的 → 激活字幕」调用）──
  if (p === '/api/license/activate' && req.method === 'POST') {
    const body = await readBody(req);
    return sendJSON(res, 200, license.activate(body.code, body.deviceId));
  }
  if (p === '/api/license/status' && req.method === 'GET') {
    return sendJSON(res, 200, license.status(u.searchParams.get('code'), u.searchParams.get('deviceId')));
  }

  // ── 一次性下载 /download/<token>?fmt= ──
  if (/^\/download\//.test(p)) {
    const dlToken = p.split('/')[2];
    // 老单：rec.dlToken；购物车多包单：rec.downloads[].url
    let rec = null, packId = null;
    for (const o of loadOrders()) {
      if (o.dlToken === dlToken && o.pack) { rec = o; packId = o.pack; break; }
      const hit = (o.downloads || []).find(d => d.url === '/download/' + dlToken);
      if (hit) { rec = o; packId = hit.packId; break; }
    }
    if (!rec) return sendJSON(res, 404, { error: 'invalid or expired download link' });
    const pack = findPack(packId);
    // 字幕包只有 JSON；即便传了 fmt=m3u8 也强制回 json
    const fmt = (pack && pack.kind === 'subtitle') ? 'json'
      : (u.searchParams.get('fmt') === 'm3u8' ? 'm3u8' : 'json');
    const file = path.join(PACKAGES, packId + '.' + fmt);
    if (!fs.existsSync(file)) return sendJSON(res, 404, { error: 'pack file missing: ' + packId + '.' + fmt });
    res.writeHead(200, {
      'Content-Type': MIME[fmt === 'm3u8' ? '.m3u8' : '.json'],
      'Content-Disposition': 'attachment; filename="' + packId + '.' + fmt + '"',
      'Access-Control-Allow-Origin': '*',
    });
    return res.end(fs.readFileSync(file));
  }

  // ── 合并下载 /download-all/<token>?fmt=m3u8|json ──
  // 多包订单一次付款后，把订单内所有电台包合成单个文件（按流地址去重），
  // 让买家「一次下载 + 在 App 里一次导入」即可；逐包 /download/<token> 仍保留。
  if (/^\/download-all\//.test(p)) {
    const bToken = p.split('/')[2];
    const rec = loadOrders().find(o => o.bundleToken === bToken);
    if (!rec || rec.status !== 'paid') return sendJSON(res, 404, { error: 'invalid or expired bundle link' });
    const ids = (rec.downloads || []).filter(d => d.kind !== 'subtitle').map(d => d.packId);
    if (ids.length < 2) return sendJSON(res, 404, { error: 'bundle requires at least 2 station packs' });
    const fmt = u.searchParams.get('fmt') === 'm3u8' ? 'm3u8' : 'json';
    let body, filename;

    if (fmt === 'm3u8') {
      const lines = ['#EXTM3U'];
      const seen = new Set();
      ids.forEach(function (id) {
        const f = path.join(PACKAGES, id + '.m3u8');
        if (!fs.existsSync(f)) return;
        let extinf = null;
        fs.readFileSync(f, 'utf-8').split(/\r?\n/).forEach(function (raw) {
          const line = raw.trim();
          if (!line) return;
          if (/^#EXTINF/i.test(line)) { extinf = line; return; }
          if (line.charAt(0) === '#') return;               // 标题/说明注释跳过
          if (extinf && !seen.has(line)) {                  // 流地址行：按 URL 去重
            seen.add(line);
            lines.push(extinf, line);
          }
          extinf = null;
        });
      });
      body = lines.join('\n') + '\n';
      filename = 'radioworkshop-bundle.m3u8';
    } else {
      const seen = new Set();
      const stations = [], packs = [];
      ids.forEach(function (id) {
        const f = path.join(PACKAGES, id + '.json');
        if (!fs.existsSync(f)) return;
        let j;
        try { j = JSON.parse(fs.readFileSync(f, 'utf-8')); } catch (e) { return; }
        const arr = Array.isArray(j) ? j : (j.stations || []);
        packs.push({ id: id, title: j.title || id, count: arr.length });
        arr.forEach(function (s) {
          const key = String(s.url || '').trim();
          if (!key || seen.has(key)) return;
          seen.add(key);
          stations.push(s);
        });
      });
      body = JSON.stringify({
        source: 'radioworkshop-bundle/' + rec.orderId,
        pack: 'bundle', title: '合并电台包', count: stations.length,
        packs: packs, stations: stations,
      }, null, 2);
      filename = 'radioworkshop-bundle.json';
    }
    res.writeHead(200, {
      'Content-Type': MIME[fmt === 'm3u8' ? '.m3u8' : '.json'],
      'Content-Disposition': 'attachment; filename="' + filename + '"',
      'Access-Control-Allow-Origin': '*',
    });
    return res.end(body);
  }

  // ── 静态（shop/web）──
  let fp = p === '/' ? '/index.html' : p;
  const file = path.join(WEB, fp);
  if (!file.startsWith(WEB)) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('404'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}).listen(PORT, () => {
  console.log('电台工坊商店 → http://localhost:' + PORT + '/   (gateway=' + GATEWAY + ')');
});
