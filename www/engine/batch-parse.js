/**
 * RadioWorkshop · 手填批量解析（纯函数）
 * 每行一个台，`名称,URL` 或 `仅URL`，`#` 开头视为注释。
 * 非 http/https URL 的行跳过。
 */
(function (global) {
  'use strict';

  function parseLines(text, defaultName) {
    var out = [];
    String(text || '').split(/\r?\n/).forEach(function (raw) {
      var line = raw.trim();
      if (!line || line.charAt(0) === '#') return;
      var comma = line.indexOf(',');
      var name, url;
      if (comma > 0) {
        name = line.substring(0, comma).trim();
        url = line.substring(comma + 1).trim();
      } else {
        name = defaultName;
        url = line;
      }
      if (!/^https?:\/\//i.test(url)) return;
      out.push({
        name: name || url.split('/').pop() || '未命名',
        url: url,
      });
    });
    return out;
  }

  global.BatchParse = { parseLines: parseLines };
})(window);
