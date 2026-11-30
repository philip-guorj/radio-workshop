/**
 * RadioWorkshop · 界面文案（zh / en）
 * 独立项目，不复用寰宇听风 i18n-manager。
 */
(function (global) {
  'use strict';
  var DICT = {
    zh: {
      appTitle: '电台工坊',
      tagline: '你自己的电台信息处理工具',
      myLibrary: '我的电台库',
      emptyLibrary: '电台库还是空的',
      emptyLibraryHint: '手填一个台，或导入 M3U 清单，开始建库。',
      addStation: '添加电台',
      batchImport: '批量导入',
      importM3u: '导入清单',
      loadSample: '加载示例清单',
      stationName: '电台名称（可选）',
      streamUrl: '流地址',
      batchDefaultName: '默认名称（可选 · 仅URL行用它）',
      batchLines: '电台清单（每行一个台）',
      inUrlHint: '格式：名称,URL 或 仅URL；每行一个台，批量去重入库。',
      diagnose: '体检',
      addToLibrary: '加入电台库',
      cancel: '取消',
      saved: '已加入',
      duplicate: '已存在，跳过',
      importing: '解析清单…',
      imported: '导入完成：新增 {added} 台，去重跳过 {skipped} 台',
      importNone: '清单里没有可用电台',
      diagChecking: '体检中…',
      diagOk: '可达 · {format}',
      diagBad: '{detail}',
      diagProxy: '需代理引擎',
      diagTimeout: '超时',
      play: '播放',
      stop: '停止',
      nowPlaying: '正在播放',
      libraryCount: '{n} 台',
      sampleNews: '示例：新闻台',
      sampleMusic: '示例：音乐台',
      delete: '移除',
      deleteConfirm: '移除这个电台？',
    },
    en: {
      appTitle: 'RadioWorkshop',
      tagline: 'Your personal radio toolkit',
      myLibrary: 'My stations',
      emptyLibrary: 'Your library is empty',
      emptyLibraryHint: 'Add a station or import an M3U playlist to start.',
      addStation: 'Add station',
      batchImport: 'Batch import',
      importM3u: 'Import playlist',
      loadSample: 'Load samples',
      stationName: 'Station name (optional)',
      streamUrl: 'Stream URL',
      batchDefaultName: 'Default name (optional · used for URL-only lines)',
      batchLines: 'Stations (one per line)',
      inUrlHint: 'Format: name,URL or just URL; one station per line, batch dedup on save.',
      diagnose: 'Diagnose',
      addToLibrary: 'Add to library',
      cancel: 'Cancel',
      saved: 'Added',
      duplicate: 'Already exists, skipped',
      importing: 'Parsing playlist…',
      imported: 'Imported: {added} new, {skipped} duplicates skipped',
      importNone: 'No usable stations in playlist',
      diagChecking: 'Checking…',
      diagOk: 'Reachable · {format}',
      diagBad: '{detail}',
      diagProxy: 'Proxy engine needed',
      diagTimeout: 'Timeout',
      play: 'Play',
      stop: 'Stop',
      nowPlaying: 'Now playing',
      libraryCount: '{n} stations',
      sampleNews: 'Sample: News',
      sampleMusic: 'Sample: Music',
      delete: 'Remove',
      deleteConfirm: 'Remove this station?',
    },
  };

  var _lang = (global.navigator && /zh(-|_)?(CN|Hans)/i.test(global.navigator.language || '')) ? 'zh' : 'en';

  function t(key, vars) {
    var s = (DICT[_lang] && DICT[_lang][key]) || (DICT.zh[key] || key);
    if (vars) {
      Object.keys(vars).forEach(function (k) {
        s = s.replace(new RegExp('\\{' + k + '\\}', 'g'), vars[k]);
      });
    }
    return s;
  }

  function setLang(l) { if (DICT[l]) _lang = l; }

  global.RW_I18N = { t: t, setLang: setLang, getLang: function () { return _lang; } };

  // 应用静态文本 i18n（[data-i18n]）：DOM 就绪时按当前语言替换一次。
  // t() 找不到 key 时返回 key 本身（安全），故对缺失属性无副作用。
  (function applyDom() {
    var run = function () {
      document.querySelectorAll('[data-i18n]').forEach(function (el) {
        var key = el.getAttribute('data-i18n');
        if (key) el.textContent = t(key);
      });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
    else run();
  })();
})(window);
