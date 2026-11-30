/**
 * 电台工坊 · 官网商店 — 字幕功能激活码
 *
 * 合规模型：App 内零付费入口；用户在官网买码 → 在 App「我的 → 激活字幕」手动输入
 * → App 拿码向本站 /api/license/activate 校验 → 服务端按首次激活时间计算到期 →
 * App 本地缓存到期时间，离线期间按本地时间判断是否解锁。
 *
 * 码本身是 60bit 随机值（不可枚举），服务端 licenses.json 是唯一真相源；
 * App 不内置任何签名密钥，反编译 App 无法自行发码。
 *
 * 状态：issued（已签发未激活）→ active（已激活）→ expired（到期）
 * 一码一设备：首次激活绑定 deviceId，换设备拒绝。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SHOP = path.join(__dirname, '..');
const FILE = path.join(SHOP, 'orders', 'licenses.json');
// 去掉易混淆的 O/0/I/1/L
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function load() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf-8')); } catch (e) { return []; }
}
function save(list) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(list, null, 2));
}

/** RW-SUB-XXXX-XXXX-XXXX（12 位 Crockford base32，60bit） */
function makeCode() {
  const bytes = crypto.randomBytes(12);
  let out = '';
  for (let i = 0; i < 12; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return 'RW-SUB-' + out.slice(0, 4) + '-' + out.slice(4, 8) + '-' + out.slice(8, 12);
}

function normalize(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}
function find(list, code) {
  const n = normalize(code);
  return list.find(r => normalize(r.code) === n);
}

/** 下单时签发激活码（kind=license 的包调用） */
function issue(pack, orderId) {
  const list = load();
  const hours = pack.license_hours || (pack.license_days || 30) * 24;
  let code = makeCode();
  while (find(list, code)) code = makeCode();
  const rec = {
    code,
    pack: pack.id,
    orderId,
    type: pack.license_type || (hours <= 24 ? 'trial' : 'monthly'),
    hours,
    issued_at: new Date().toISOString(),
    activated_at: null,
    expires_at: null,
    device_id: null,
    status: 'issued',
  };
  list.push(rec);
  save(list);
  return code;
}

function view(rec) {
  if (!rec) return { ok: false, reason: 'invalid_code' };
  if (rec.status === 'issued') return { ok: false, reason: 'not_activated' };
  if (rec.status !== 'active') return { ok: false, reason: 'invalid_code' };
  const remain = new Date(rec.expires_at).getTime() - Date.now();
  if (remain <= 0) return { ok: false, reason: 'expired', expiresAt: rec.expires_at, type: rec.type };
  return {
    ok: true, type: rec.type, expiresAt: rec.expires_at,
    remainingSec: Math.floor(remain / 1000), deviceId: rec.device_id,
  };
}

/** 首次激活：绑定设备并开始计时；同码同设备重复调用只读状态 */
function activate(code, deviceId) {
  const list = load();
  const rec = find(list, code);
  if (!rec) return { ok: false, reason: 'invalid_code' };
  const dev = String(deviceId || '').trim();
  if (!dev) return { ok: false, reason: 'missing_device' };
  if (rec.status === 'issued') {
    rec.status = 'active';
    rec.device_id = dev;
    rec.activated_at = new Date().toISOString();
    rec.expires_at = new Date(Date.now() + rec.hours * 3600 * 1000).toISOString();
    save(list);
    return view(rec);
  }
  if (rec.device_id !== dev) return { ok: false, reason: 'device_mismatch' };
  return view(rec);
}

/** 只读状态（App 启动时本地缓存过期后可重新拉一次） */
function status(code, deviceId) {
  const rec = find(load(), code);
  if (!rec) return { ok: false, reason: 'invalid_code' };
  if (rec.status === 'active' && deviceId && rec.device_id !== String(deviceId)) {
    return { ok: false, reason: 'device_mismatch' };
  }
  return view(rec);
}

/** 卖家核账时按订单号取码（confirm 响应里回传） */
function codeForOrder(orderId) {
  const rec = load().find(r => r.orderId === orderId);
  return rec ? rec.code : null;
}

module.exports = { issue, activate, status, codeForOrder, makeCode, normalize, FILE };
