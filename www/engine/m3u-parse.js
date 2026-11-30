/**
 * RadioWorkshop · M3U / M3U8 / PL 清单解析器
 * 对齐 docs/station-import.md 的口径：#EXTINF 解析 + 去重（url+name）。
 * 纯前端，无后端。
 */
(function (global) {
  'use strict';

  // 解析 M3U/M3U8 文本 → [{name, url}]
  function parseM3U(text) {
    var lines = String(text || '').split(/\r?\n/);
    var out = [];
    var pendingName = null;
    var i = 0;
    for (; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      if (line.charAt(0) === '#') {
        if (/^#EXTM3U/i.test(line)) { pendingName = null; continue; }
        if (/^#EXTINF:/i.test(line)) {
          // #EXTINF:[duration],[attrs,]name —— M3U 标准：第一个逗号后是 description(可含逗号)
          // duration 可省略或为负(-1)。取第一个逗号后的整段作为 name。
          var m = line.match(/^#EXTINF:\s*(-?\d+(?:\.\d+)?)?\s*,(.*)$/i);
          if (m) {
            pendingName = (m[2] || '').trim();
          }
          continue;
        }
        // 其它 # 标签忽略
        continue;
      }
      // 非注释行 = URL（M3U8 允许带注释的 URL）
      var url = line.replace(/^#\s*/, '').trim();
      if (/^https?:\/\//i.test(url)) {
        out.push({ name: pendingName || url.split('/').pop() || '未命名', url: url });
      }
      pendingName = null;
    }
    return out;
  }

  // 解析 .pls（INI 风格）→ [{name, url}]
  function parsePLS(text) {
    var out = [];
    var re = /FileURL(\d+)\s*=\s*([^;\n]+)/gi;
    var nameRe = /Title(\d+)\s*=\s*([^;\n]+)/gi;
    var urls = {}, names = {};
    var m;
    while ((m = re.exec(text))) urls[m[1]] = m[2].trim();
    while ((m = nameRe.exec(text))) names[m[1]] = m[2].trim();
    var keys = Object.keys(urls);
    for (var i = 0; i < keys.length; i++) {
      var u = urls[keys[i]];
      if (/^https?:\/\//i.test(u)) {
        out.push({ name: names[keys[i]] || u.split('/').pop() || '未命名', url: u });
      }
    }
    return out;
  }

  function parse(text, type) {
    type = type || 'auto';
    var src = String(text || '');
    if (type === 'pls') return parsePLS(src);
    if (type === 'm3u') return parseM3U(src);
    // auto：有 M3U 特征 → m3u；否则有 PLS 特征(FileURL=) → pls；兜底 m3u
    if (/#EXTM3U/i.test(src) || /#EXTINF:/i.test(src)) return parseM3U(src);
    if (/FileURL\d+\s*=/i.test(src)) return parsePLS(src);
    return parseM3U(src);
  }

  global.M3U = { parse: parse, parseM3U: parseM3U, parsePLS: parsePLS };
})(window);
