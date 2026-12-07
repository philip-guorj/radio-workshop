/**
 * 电台工坊 (RW) Service Worker — 启动提速核心
 *
 * 背景：APK 通过 Capacitor server.url 从远端 /app/ 加载 4.1MB 静态资源，
 *      index.html 原本注册了 sw.js 但文件不存在 → 每次启动全量重下，弱网 15s+。
 * 策略：
 *   1) install 预缓存首屏最小集（HTML/CSS/核心引擎），不阻塞页面；
 *   2) 静态资源 stale-while-revalidate：命中缓存立即返回，后台静默更新；
 *   3) 导航请求 network-first（短超时）→ 缓存兜底，兼顾发版可见性与离线可用；
 *   4) app-version.json / API / 代理 请求不缓存，保证更新检查与业务数据实时。
 *
 * 缓存名带版本前缀，升级时 activate 自动清理旧缓存。
 */
'use strict';

var CACHE_VERSION = 'v46'; // 与 App 版本同步：发版必须改这里，旧缓存整批失效
var CACHE_NAME = 'rw-shell-' + CACHE_VERSION;

// 首屏最小集：这些是解析首帧前必须有的文件，install 时一次性预取。
// 其余脚本在页面首次请求时由 SW 按需缓存（stale-while-revalidate）。
var PRECACHE = [
  './',
  './index.html',
  './styles.css',
  './manifest.json',
  './rw-local.js',
  './rw-local-db.js',
  './event-bus.js'
];

// 不缓存：更新清单、业务 API、代理、第三方
function _skip(url) {
  if (url.origin !== self.location.origin) return true;
  var p = url.pathname.toLowerCase();
  if (p.indexOf('app-version.json') !== -1) return true;
  if (p.indexOf('/api/') !== -1) return true;
  if (p.indexOf('/__local__') !== -1) return true;
  if (p.indexOf('/proxy/') !== -1) return true;
  if (/\.(m3u8|ts|mp3|mp4)$/.test(p)) return true;
  return false;
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      // 单个文件失败不应让整个 SW 安装失败
      return Promise.all(PRECACHE.map(function (u) {
        return cache.add(new Request(u, { cache: 'reload' })).catch(function () {});
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k.indexOf('rw-shell-') === 0 && k !== CACHE_NAME) return caches.delete(k);
        return null;
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

// 导航：网络优先。【绝不回退旧 index.html】——发版可见性优先于离线兜底。
// 旧实现 network-first + 1.2s 超时回退 caches.match('./index.html')，弱网/首启时
// 会把【上一版】index.html 从 cache 取出复用，其内嵌 ?v= 旧脚本又命中旧 cache，
// 导致整个 App 停留在旧版（如 rwOpenSourcesSmart 等新函数不存在），表现为
// 「装了新版但功能没生效」。改为：拿到网络结果就回写 cache；失败/超时不展示旧版，
// 直接回 504，由页面自身兜底，保证用户永远看到最新构建。
function _navigation(request) {
  var timeout = new Promise(function (resolve) {
    setTimeout(function () { resolve(null); }, 2500);
  });
  var net = fetch(request).then(function (res) {
    if (res && res.ok) {
      var copy = res.clone();
      caches.open(CACHE_NAME).then(function (c) { c.put(request, copy); });
    }
    return res;
  }).catch(function () { return null; });

  return Promise.race([net, timeout]).then(function (res) {
    // 不回退旧 index.html：拿不到新版就给 504，让页面重新导航/刷新拿到最新构建
    if (res) return res;
    return new Response('', { status: 504, statusText: 'update-wait' });
  });
}

// 静态资源：带 ?v= 版本号的资源用【网络优先】（发版必刷新，避免 stale-while-revalidate
// 命中旧 cache 把新版功能挡在外面）；其余资源 stale-while-revalidate。
function _staleWhileRevalidate(request) {
  var versioned = /[?&]v=[\d.]+/.test(request.url) || /\?v=/.test(request.url);
  if (versioned) {
    // 网络优先：先取网络，成功后回写 cache；失败再退缓存
    var net = fetch(request).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(CACHE_NAME).then(function (c) { c.put(request, copy); });
      }
      return res;
    }).catch(function () { return null; });
    return net.then(function (res) {
      if (res) return res;
      return caches.match(request).then(function (cached) {
        return cached || new Response('', { status: 504, statusText: 'offline' });
      });
    });
  }
  return caches.match(request).then(function (cached) {
    var updating = fetch(request).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(CACHE_NAME).then(function (c) { c.put(request, copy); });
      }
      return res;
    }).catch(function () { return null; });

    if (cached) {
      updating.catch(function () {});
      return cached;
    }
    return updating.then(function (res) {
      return res || new Response('', { status: 504, statusText: 'offline' });
    });
  });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (_skip(url)) return;

  if (req.mode === 'navigate') {
    event.respondWith(_navigation(req));
    return;
  }
  // 只接管静态资源类型（脚本/样式/图片/字体/清单），避免误伤其它请求
  if (/\.(js|css|json|png|svg|ico|webp|jpg|jpeg|gif|woff2?|ttf)(\?|$)/i.test(url.pathname)) {
    event.respondWith(_staleWhileRevalidate(req));
  }
});
