/**
 * RadioWorkshop · 流体检（stream diagnose）
 * 自包含：给定一个流 URL，探测 格式/可达性/CORS/是否需代理/码率。
 * 普通播放器给不了"这个台在我这儿能不能稳定放"，这是本工具的核心价值点。
 *
 * 探测分两级：
 *   1) 本地 fetch（快，能判可达 + CORS + 格式）
 *   2) 可选"出声体检"（需代理引擎可达时用代理再测一次）
 * 不依赖上游项目后端目录，仅复用其 br 代理做技术转发。
 */
(function (global) {
  'use strict';

  function detectFormat(url) {
    return global.StreamRouter ? global.StreamRouter.detectType(url) : 'generic';
  }

  // 单个 URL 体检。返回 Promise<{url, ok, format, needProxy, status, detail, ms}>
  function diagnose(url, opts) {
    opts = opts || {};
    var start = Date.now();
    var format = detectFormat(url);
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, opts.timeout || 8000);

    return fetch(url, { method: 'GET', mode: 'cors', signal: ctrl.signal, cache: 'no-store' })
      .then(function (res) {
        clearTimeout(timer);
        var ct = res.headers.get('content-type') || '';
        var result = {
          url: url, ok: res.ok, format: format,
          status: res.status, statusText: res.statusText,
          contentType: ct, needProxy: false, ms: Date.now() - start,
          detail: '',
        };
        // CORS 通但 HTTP 失败
        if (!res.ok) {
          result.detail = 'HTTP ' + res.status;
          result.needProxy = true; // 4xx/5xx 多半是直连被拒，代理可能能救
        }
        return result;
      })
      .catch(function (e) {
        clearTimeout(timer);
        var aborted = (e && e.name === 'AbortError');
        return {
          url: url, ok: false, format: format,
          status: 0, statusText: '', contentType: '',
          needProxy: true, ms: Date.now() - start,
          detail: aborted ? '超时(' + (opts.timeout || 8000) + 'ms)' : 'CORS/网络受限（需代理引擎）',
          fatal: aborted,
        };
      });
  }

  // 批量体检，返回 Promise<results[]>
  function diagnoseMany(urls, opts) {
    return Promise.all(urls.map(function (u) { return diagnose(u, opts); }));
  }

  global.StreamDiagnose = { diagnose: diagnose, diagnoseMany: diagnoseMany, detectFormat: detectFormat };
})(window);
