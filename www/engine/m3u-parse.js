/**
 * RadioWorkshop · 清单解析器（M3U / M3U8 / PL / JSON / CSV）
 *
 * 定位：把各种来源的电台清单统一解析成 [{name, url, ...元数据}]，
 * 交给 station-store 去重入库。纯前端，无后端。
 *
 * 兼容格式：
 *   - M3U/M3U8（#EXTINF）
 *   - PLS（INI 风格 FileURL= / Title=）
 *   - JSON（数组 / {stations:[..]} / 单对象；字段名容错）
 *   - CSV（首行表头，至少含 url/stream/name 列；其余列原样保留）
 *
 * 元数据保留字段（对齐上游项目 stations 导出，便于其数据库筛出文件直接导入）：
 *   country / countrycode / language / tags / favoritecode /
 *   stream_type / codec / bitrate / hls / favicon / homepage
 * URL/名称字段名容错：url|url_resolved|stream|address|location|streamurl；name|title|stationname|station。
 */
(function (global) {
  'use strict';

  var URL_KEYS = ['url', 'url_resolved', 'stream', 'address', 'location', 'streamurl'];
  var NAME_KEYS = ['name', 'title', 'stationname', 'station'];
  // 同构字段集（对齐 radiobreeze.stations 核心列）；M3U 扩展属性 / JSON / CSV 统一透传这些
  var META_KEYS = ['country', 'countrycode', 'state', 'language', 'languagecodes',
                   'content_type', 'tags', 'favoritecode', 'stream_type', 'codec',
                   'bitrate', 'hls', 'delay_ms', 'quality_score', 'audio_ok',
                   'timezone', 'favicon', 'homepage'];

  // URL 归一化：上游清单里常有 `http:host/path`（少两个斜杠）、`http:/host`（少一个）
  // 这类笔误，浏览器里 fake 不出来但真的打不开。补齐成 `http://host/path` 再判断协议。
  function fixUrl(raw) {
    var s = String(raw || '').trim();
    if (!s) return '';
    var m = /^(https?):\/*/i.exec(s);
    if (m) return m[1].toLowerCase() + '://' + s.slice(m[0].length);
    return s;
  }

  // 单条对象 → {name, url, ...非空元数据}；缺有效 URL 返回 null
  function normalizeEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var lower = {};
    Object.keys(raw).forEach(function (k) { lower[String(k).toLowerCase()] = raw[k]; });
    var url = '';
    for (var i = 0; i < URL_KEYS.length; i++) {
      var v = lower[URL_KEYS[i]];
      if (v && String(v).trim()) { url = fixUrl(v); break; }
    }
    if (!/^https?:\/\/[^\s/]+/i.test(url)) return null;
    var name = '';
    for (var j = 0; j < NAME_KEYS.length; j++) {
      var nv = lower[NAME_KEYS[j]];
      if (nv && String(nv).trim()) { name = String(nv).trim(); break; }
    }
    // 电台工坊：全字段透传。上游项目导出的电台包字段必须原样保留，
    // 不再用 META_KEYS 白名单截断（否则 stationuuid/votes/clickcount 等会丢）。
    var out = {};
    Object.keys(raw).forEach(function (k) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') return;
      out[k] = raw[k];
    });
    out.name = name || url.split('/').pop() || '未命名';
    out.url = url;
    return out;
  }

  // 解析 #EXTINF 行 → {name, ...扩展属性}
  // 兼容两种主流写法（此前只认第二种，标准 IPTV 清单会丢台名和全部属性）：
  //   1) 标准 IPTV / VLC：属性在逗号前 —— #EXTINF:-1 tvg-id="x" tvg-country="CH",One FM
  //   2) 部分工具：属性在逗号后 —— #EXTINF:0,countrycode="CH" codec="MP3",One FM
  // 台名 = 逗号后去掉属性段剩下的文本（为空时退回逗号前剩余文本），
  // 因此台名里自带逗号（"Radio, The Best"）也能完整保留。
  var RE_ATTR_SRC = '([A-Za-z0-9_-]+)\\s*=\\s*"([^"]*)"';
  // 常见 IPTV 扩展属性 → 本库字段；语义不明确的（tvg-id/tvg-name/group-title）不硬塞
  var ATTR_ALIAS = { 'tvg-country': 'countrycode', 'tvg-language': 'language', 'tvg-logo': 'favicon' };

  function collectAttrs(s, out) {
    var re = new RegExp(RE_ATTR_SRC, 'g');
    var m;
    while ((m = re.exec(String(s || ''))) !== null) {
      var k = m[1].toLowerCase();
      var key = Object.prototype.hasOwnProperty.call(ATTR_ALIAS, k) ? ATTR_ALIAS[k] : k;
      if (!key) continue;
      out[key] = m[2];
    }
  }
  function stripAttrs(s) {
    return String(s || '').replace(new RegExp(RE_ATTR_SRC, 'g'), ' ');
  }
  // 定位「属性段」与「台名」之间的分隔逗号：必须跳过引号内的逗号。
  // 反例：tags="pop,top 40" —— 用 indexOf(',') 会切在引号内部，head 变成
  // `-1 tags="pop`（属性不闭合被丢弃），台名被污染成 `top 40",真实台名`。
  // 导出器补齐 tags/country 之后，这种值大量存在，必须先按引号状态切分。
  function splitCommaIndex(s) {
    var inQ = false;
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i);
      if (c === '"') inQ = !inQ;
      else if (c === ',' && !inQ) return i;
    }
    return -1;
  }

  function parseExtInfLine(line) {
    var body = String(line || '').replace(/^#EXTINF:\s*/i, '');
    var ci = splitCommaIndex(body);
    var head = ci >= 0 ? body.slice(0, ci) : body;
    var tail = ci >= 0 ? body.slice(ci + 1) : '';
    head = head.replace(/^\s*-?\d+(?:\.\d+)?\s*/, ''); // 去掉时长（-1 / 0 / 120.5）
    var e = {};
    collectAttrs(head, e);
    collectAttrs(tail, e); // 逗号后的属性覆盖逗号前
    var name = stripAttrs(tail).replace(/^[\s,]+/, '').replace(/\s+/g, ' ').trim();
    if (!name) name = stripAttrs(head).replace(/^[\s,]+/, '').replace(/\s+/g, ' ').trim();
    e.name = name;
    return e;
  }

  // 解析 M3U/M3U8 文本 → [{name, url, ...元数据}]
  function parseM3U(text) {
    var lines = String(text || '').split(/\r?\n/);
    var out = [];
    var pending = null; // {name, ...扩展属性}
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      if (line.charAt(0) === '#') {
        if (/^#EXTM3U/i.test(line)) { pending = null; continue; }
        if (/^#EXTINF:/i.test(line)) { pending = parseExtInfLine(line); continue; }
        continue; // 其它 # 标签忽略
      }
      var url = fixUrl(line.replace(/^#\s*/, ''));
      if (/^https?:\/\/[^\s/]+/i.test(url)) {
        var e = { url: url };
        if (pending) { for (var k in pending) { if (Object.prototype.hasOwnProperty.call(pending, k)) e[k] = pending[k]; } }
        e.name = e.name || url.split('/').pop() || '未命名';
        out.push(e);
      }
      pending = null;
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

  // 解析 JSON → [{name, url, ...元数据}]；坏 JSON 返回 []
  function parseJSON(text) {
    var data;
    try { data = JSON.parse(String(text || '')); } catch (e) { return []; }
    var arr;
    if (Array.isArray(data)) arr = data;
    else if (data && typeof data === 'object') {
      // 兼容上游项目各类导出包外壳：stations / data / items / results / stations_data
      var keys = ['stations', 'data', 'items', 'results', 'stations_data'];
      arr = null;
      for (var ki = 0; ki < keys.length; ki++) {
        if (Array.isArray(data[keys[ki]])) { arr = data[keys[ki]]; break; }
      }
      if (!arr) arr = [data];
    } else return [];
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var e = normalizeEntry(arr[i]);
      if (e) out.push(e);
    }
    return out;
  }

  // 解析单行 CSV（处理引号内逗号 + 双引号转义）
  function parseCSVLine(line) {
    var out = [], cur = '', inQ = false;
    for (var i = 0; i < line.length; i++) {
      var c = line.charAt(i);
      if (inQ) {
        if (c === '"') {
          if (line.charAt(i + 1) === '"') { cur += '"'; i++; } else inQ = false;
        } else cur += c;
      } else {
        if (c === '"') inQ = true;
        else if (c === ',') { out.push(cur); cur = ''; }
        else cur += c;
      }
    }
    out.push(cur);
    return out.map(function (s) { return s.trim(); });
  }

  // 解析 CSV（首行表头）→ [{name, url, ...元数据}]
  function parseCSV(text) {
    var lines = String(text || '').split(/\r?\n/).filter(function (l) { return l.trim(); });
    if (lines.length < 2) return [];
    var header = parseCSVLine(lines[0]).map(function (h) { return h.toLowerCase(); });
    var urlIdx = -1;
    for (var i = 0; i < URL_KEYS.length; i++) {
      urlIdx = header.indexOf(URL_KEYS[i]);
      if (urlIdx >= 0) break;
    }
    if (urlIdx < 0) return []; // 没有 url/stream 列 → 不可识别为电台 CSV
    var out = [];
    for (var r = 1; r < lines.length; r++) {
      var cols = parseCSVLine(lines[r]);
      var obj = {};
      for (var c = 0; c < header.length; c++) obj[header[c]] = cols[c] !== undefined ? cols[c] : '';
      var e = normalizeEntry(obj);
      if (e) out.push(e);
    }
    return out;
  }

  function parse(text, type) {
    var src = String(text || '').trim();
    var head = src.charAt(0);
    if (type === 'json') return parseJSON(src);
    if (type === 'csv') return parseCSV(src);
    if (type === 'pls') return parsePLS(src);
    if (type === 'm3u') return parseM3U(src);
    // auto
    if (head === '[' || head === '{') return parseJSON(src); // 视为 JSON；坏 JSON 返回 []
    if (/#EXTM3U/i.test(src) || /#EXTINF:/i.test(src)) return parseM3U(src);
    if (/FileURL\d+\s*=/i.test(src)) return parsePLS(src);
    // CSV：首行含逗号且表头出现 url/name/stream 字样
    var firstLine = (src.split(/\r?\n/)[0] || '').toLowerCase();
    if (firstLine.indexOf(',') >= 0 &&
        (firstLine.indexOf('url') >= 0 || firstLine.indexOf('name') >= 0 || firstLine.indexOf('stream') >= 0)) {
      return parseCSV(src);
    }
    return parseM3U(src); // 兜底
  }

  global.M3U = {
    parse: parse, parseM3U: parseM3U, parsePLS: parsePLS,
    parseJSON: parseJSON, parseCSV: parseCSV, normalizeEntry: normalizeEntry,
  };
})(window);
