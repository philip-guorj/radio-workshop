#!/usr/bin/env node
/**
 * RadioWorkshop · 本地 dev server（静态 www/，无代理，纯前端自测）
 * 用法：node scripts/dev-server.js 8080
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const WWW = path.join(__dirname, '..', 'www');
const PORT = parseInt(process.argv[2] || process.env.PORT || '8080', 10);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.m3u8': 'application/vnd.apple.mpegurl; charset=utf-8',
};

// 本地适配：照抄的 UI 里有模块直接 fetch(getApiUrl()+'/xxx')，
// getApiUrl() 返回 /__local__。这里统一就地返回空桩，确保零外联、零 404。
function stubJSON(res, path) {
  let body = { ok: true, status: 'ok', data: [] };
  if (/\/stats/.test(path)) body = { total: 0, online: 0, countries: 0, languages: 0 };
  else if (/\/ping|\/health|\/connectivity/.test(path)) body = { status: 'ok', online: true };
  else if (/\/geo|\/language|\/location/.test(path)) body = { language: 'zh', country: 'CN', data: {} };
  else if (/\/recommend|\/discover|\/stations/.test(path)) body = { data: [], stations: [] };
  else if (/\/entitlement/.test(path)) body = { is_vip: true, vip: true };
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  // 拦截所有 API 桩路径（含 /api/v2/usage 埋点）
  if (p.indexOf('/__local__') === 0 || p.indexOf('/api/') === 0 || p === '/health') {
    return stubJSON(res, p);
  }
  // 图标代理/本地图标占位（避免 404 噪声；电台工坊不缓存云端图标）
  if (p.indexOf('/proxy/icon') === 0 || p.indexOf('/icons/') === 0) {
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
    res.end('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><rect width="48" height="48" fill="#1a2035"/></svg>');
    return;
  }
  if (p === '/' || p === '') p = '/index.html';
  const file = path.join(WWW, p);
  // 防目录穿越
  if (!file.startsWith(WWW)) { res.writeHead(403); res.end('forbidden'); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('404'); return; }
    const ext = path.extname(file);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(data);
  });
}).listen(PORT, () => {
  console.log('RadioWorkshop dev server → http://localhost:' + PORT + '/');
});
