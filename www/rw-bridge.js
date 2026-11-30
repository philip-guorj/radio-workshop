/**
 * RadioWorkshop · JS ↔ 原生桥（Capacitor iOS）
 *  1) 把 web 播放状态同步给原生 NowPlaying（标题 + 播放/暂停）
 *  2) 接收原生锁屏控制命令 → 驱动 web <audio> 播放/暂停/停止
 * 仅 Capacitor 原生环境生效；纯浏览器/模拟器 web 上下文静默跳过。
 */
(function (global) {
  'use strict';

  var isNative = !!(global.Capacitor && global.Capacitor.isNativePlatform && global.Capacitor.isNativePlatform());
  if (!isNative) { global.__rwAudioCommand = function () {}; return; }

  var Handler = function () {
    try { return global.webkit && global.webkit.messageHandlers && global.webkit.messageHandlers.rwAudio; }
    catch (e) { return null; }
  };

  function post(obj) {
    var h = Handler();
    if (h) { try { h.postMessage(obj); } catch (e) {} }
  }

  // 供 app.js 调用：更新锁屏/控制中心 NowPlaying
  global.RW_NowPlaying = {
    update: function (title, playing) {
      post({ action: 'nowplaying', title: title || '', playing: !!playing });
    },
  };

  // 供原生 lock-screen 命令回调：play/pause/stop/toggle
  // app.js 实现 __rwAudioAction；这里做原生→web 的转接。
  global.__rwAudioCommand = function (action) {
    if (typeof global.__rwAudioAction === 'function') global.__rwAudioAction(action);
  };
})(window);
