/**
 * rw-config.js — 电台工坊功能开关（单一真源）
 *
 * subtitlePremium:
 *   false → 「首次提审」形态：App 内不出现任何字幕入口/价格/购买/恢复购买/激活码，
 *           不查 StoreKit、不监听交易，CC 按钮不出现，RWLicense.isUnlocked() 恒为 false。
 *   true  → 上架后打开的高级功能（StoreKit 月卡 + 1 小时体验 + 恢复购买；Web 仍走官网码）。
 *
 * 改完必须 `npx cap copy ios`，再重新出包提交。
 * 原生侧同值开关：ios/App/App/AppDelegate.swift 的 IAPBridge.featureEnabled。
 *
 * 开发/冒烟测试可在 http(s)://localhost 下预置 window.RW_CONFIG 覆盖（见 scripts/smoke-ui.cjs）；
 * 打包运行环境（capacitor:// 或 file://）一律以本文件的 BASE 为准，不接受外部覆盖。
 */
(function () {
  'use strict';

  var BASE = { subtitlePremium: false };

  var devHost = false;
  try {
    var host = String(location.hostname || '').toLowerCase();
    var proto = String(location.protocol || '').toLowerCase();
    devHost = (host === 'localhost' || host === '127.0.0.1') && (proto === 'http:' || proto === 'https:');
  } catch (e) { devHost = false; }

  var merged = {};
  for (var k in BASE) if (Object.prototype.hasOwnProperty.call(BASE, k)) merged[k] = BASE[k];
  if (devHost && window.RW_CONFIG && typeof window.RW_CONFIG === 'object') {
    for (var k2 in window.RW_CONFIG) {
      if (Object.prototype.hasOwnProperty.call(window.RW_CONFIG, k2)) merged[k2] = window.RW_CONFIG[k2];
    }
  }
  window.RW_CONFIG = merged;

  /** 统一读取入口：任何脚本都用它，别直接摸 RW_CONFIG，避免漏判。 */
  window.RWFeature = function (name) {
    try { return !!(window.RW_CONFIG && window.RW_CONFIG[name]); } catch (e) { return false; }
  };
})();
