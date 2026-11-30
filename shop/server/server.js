#!/usr/bin/env node
/**
 * 电台工坊 · 官网商店 server（零依赖，Node 内置 http）
 *
 * 静态：shop/web/*（商店前端） + shop/packages/*（包文件，仅经 /download 签发，不裸公开）
 * API：
 *   GET  /api/catalog    → catalog.json（包目录，含台数/价格/格式）
 *   POST /api/checkout  { packId, gateway?, payer? } → 下单，返回 { orderId, status, downloadUrl?/note? }
 *   GET  /download/<token>?fmt=json|m3u8 → 一次性下载对应包文件（按订单 dlToken 鉴权）
 *
 * 启动：node shop/server/server.js [port]   （默认 8090）
 * 网关：GATEWAY=manual|stripe|wechat|alipay（默认 manual，零外部依赖跑通全流程）
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const gateway = require('./gateway');

const SHOP = path.join(__dirname, '..');
const WEB = path.join(SHOP, 'web');
const PACKAGES = path.join(SHOP, 'packages');
const CATALOG = path.join(SHOP, 'catalog.json');
const ORDERS = path.join(SHOP, 'orders', 'orders.json');
const PORT = parseInt(process.argv[2] || process.env.PORT || '8090', 10);
const GATEWAY = process.env.GATEWAY || 'manual';
// 卖家核账口令（wechat 个人收款码场景）：confirm 端点必须携带，防买家自助解锁
const ADMIN_TOKEN = process.env.RW_ADMIN_TOKEN || '';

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
    const pack = findPack(body.packId);
    if (!pack) return sendJSON(res, 404, { error: 'unknown pack: ' + body.packId });
    const result = gateway.order(pack, body.payer, GATEWAY);
    return sendJSON(res, 200, { packId: pack.id, gateway: GATEWAY, ...result });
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

  // ── 一次性下载 /download/<token>?fmt= ──
  if (/^\/download\//.test(p)) {
    const dlToken = p.split('/')[2];
    const rec = loadOrders().find(o => o.dlToken === dlToken);
    if (!rec) return sendJSON(res, 404, { error: 'invalid or expired download link' });
    const fmt = u.searchParams.get('fmt') === 'm3u8' ? 'm3u8' : 'json';
    const file = path.join(PACKAGES, rec.pack + '.' + fmt);
    if (!fs.existsSync(file)) return sendJSON(res, 404, { error: 'pack file missing: ' + rec.pack + '.' + fmt });
    res.writeHead(200, {
      'Content-Type': MIME[fmt === 'm3u8' ? '.m3u8' : '.json'],
      'Content-Disposition': 'attachment; filename="' + rec.pack + '.' + fmt + '"',
      'Access-Control-Allow-Origin': '*',
    });
    return res.end(fs.readFileSync(file));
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
