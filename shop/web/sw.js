/**
 * 自毁 Service Worker
 *
 * 背景：本站根路径（/）此前是「电台工坊 PWA」，注册过 App 的 sw.js，
 * 作用域是 /，并且缓存了 index.html 与 styles.css。后来根路径改为「电台清单商店」，
 * 但访客浏览器里的旧 SW 仍在生效 —— 会把缓存的 App 页面/样式喂给商店页，
 * 表现为商店样式全乱、甚至看起来像被回滚到旧版本。
 *
 * 商店自身不使用 Service Worker，因此这里主动退场：
 *   1) install 立即接管，不等待旧页面关闭；
 *   2) activate 删掉全部 rw-* 缓存、注销自身；
 *   3) 通知已打开的窗口重新加载，拿到干净的线上页面。
 *
 * 注意：/app/（App 远程 web）的作用域是 /app/，由 app-web/sw.js 单独负责，不受影响。
 */
self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    try {
      var keys = await caches.keys();
      await Promise.all(keys.map(function (k) {
        // 只清本站自己建的缓存，避免误删同源其它应用的缓存
        return /^rw-/.test(k) ? caches.delete(k) : Promise.resolve(false);
      }));
    } catch (e) { /* 存储不可用时忽略 */ }

    try {
      await self.registration.unregister();
    } catch (e) { /* 已注销 */ }

    try {
      var clients = await self.clients.matchAll({ type: 'window' });
      clients.forEach(function (c) { c.navigate(c.url).catch(function () {}); });
    } catch (e) { /* 无窗口可刷新 */ }
  })());
});

// 旧 SW 若仍在拦截导航，这里直接放行到网络，绝不返回缓存
self.addEventListener('fetch', function (event) {
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(function () {
      return new Response('', { status: 503, statusText: 'Service Unavailable' });
    }));
  }
});
