/**
 * RadioWorkshop · 胶水层
 * 把 engine/ 四个模块（路由/本地库/M3U/体检）接到 index.html。
 * 自包含，不依赖寰宇听风。
 */
(function (global) {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var t = global.RW_I18N ? global.RW_I18N.t : function (k, v) { return global.RW_I18N ? global.RW_I18N.t(k, v) : k; };
  function tr(key, vars) { return global.RW_I18N.t(key, vars); }

  var audio = null;
  var hlsInstance = null;
  var playingUuid = null;

  // ── 示例清单（用户主动点才加载，非 App 自动分发 —— 合规灰区里最安全的一招）
  var SAMPLES = {
    news: [
      { name: 'BBC World Service', url: 'http://stream.live.vc.bbcmedia.co.uk/bbc_world_service', source: 'sample' },
      { name: 'VOC News', url: 'https://live.voc.com.au/vocnews', source: 'sample' },
      { name: 'Radio France', url: 'https://r5.radiofrance.fr/r5-midfi.mp3', source: 'sample' },
    ],
    music: [
      { name: 'Global Player', url: 'https://stream.zeno.fm/mu5r2u28g88uv', source: 'sample' },
      { name: 'KEXP 90.3 Seattle', url: 'http://live-mp3-128.kexp.org/kexp128.mp3', source: 'sample' },
      { name: 'Classic FM', url: 'http://media-ice.musicradio.com/ClassicFMMP3', source: 'sample' },
    ],
  };

  // ── 渲染电台库 ──
  function renderLibrary() {
    global.StationStore.all().then(function (stations) {
      var list = $('list');
      list.innerHTML = '';
      var count = $('count');
      var empty = $('empty');
      if (!stations.length) {
        empty.classList.remove('hidden');
        list.classList.add('hidden');
        count.textContent = '';
        return;
      }
      empty.classList.add('hidden');
      list.classList.remove('hidden');
      count.textContent = tr('libraryCount', { n: stations.length });
      stations.forEach(function (s) {
        var card = document.createElement('div');
        card.className = 'card';
        card.dataset.uuid = s.uuid;

        var name = document.createElement('div');
        name.className = 'name';
        name.innerHTML = '<div class="t"></div><div class="u"></div>';
        name.querySelector('.t').textContent = s.name || '未命名';
        name.querySelector('.u').textContent = s.url || '';

        var badge = document.createElement('span');
        badge.className = 'badge ' + (s.source || 'manual');
        badge.textContent = s.source === 'sample' ? '示例' : (s.source === 'm3u' ? 'M3U' : '手填');

        var play = document.createElement('button');
        play.className = 'mini play';
        play.textContent = tr('play');
        play.onclick = function () { playStation(s); };

        var del = document.createElement('button');
        del.className = 'mini';
        del.textContent = tr('delete');
        del.onclick = function () {
          if (confirm(tr('deleteConfirm'))) {
            global.StationStore.remove(s.uuid).then(renderLibrary);
          }
        };

        card.appendChild(name);
        card.appendChild(badge);
        card.appendChild(play);
        card.appendChild(del);
        list.appendChild(card);
      });
    });
  }

  // ── 添加电台（手填，支持一次多行批量）──
  function addStation() {
    var defaultName = $('in-name').value.trim();
    var list = global.BatchParse.parseLines($('in-url').value, defaultName).map(function (e) {
      return {
        name: e.name, url: e.url, source: 'manual',
        stream_type: global.StreamRouter.detectType(e.url),
      };
    });
    if (!list.length) { alert(tr('importNone')); return; }
    global.StationStore.addMany(list).then(function (r) {
      $('add-panel').classList.remove('open');
      $('in-name').value = ''; $('in-url').value = '';
      $('diag-inline').textContent = '';
      if (r.added + r.skipped > 0) alert(tr('imported', { added: r.added, skipped: r.skipped }));
      renderLibrary();
    });
  }

  // ── M3U 导入 ──
  function importFile(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var text = reader.result;
      var entries = global.M3U.parse(text, 'auto');
      if (!entries.length) { alert(tr('importNone')); return; }
      var list = entries.map(function (e) {
        return {
          name: e.name, url: e.url, source: 'm3u',
          stream_type: global.StreamRouter.detectType(e.url),
        };
      });
      global.StationStore.addMany(list).then(function (r) {
        alert(tr('imported', { added: r.added, skipped: r.skipped }));
        renderLibrary();
      });
    };
    reader.readAsText(file);
  }

  // ── 示例清单 ──
  function loadSample(key) {
    var list = (SAMPLES[key] || []).map(function (e) {
      return { name: e.name, url: e.url, source: 'sample', stream_type: global.StreamRouter.detectType(e.url) };
    });
    global.StationStore.addMany(list).then(function (r) {
      if (r.added + r.skipped > 0) alert(tr('imported', { added: r.added, skipped: r.skipped }));
      renderLibrary();
    });
  }

  // ── 播放（HLS → hls.js；其余 → 原生 audio）──
  function notifyNowPlaying(title, playing) {
    if (global.RW_NowPlaying && global.RW_NowPlaying.update) global.RW_NowPlaying.update(title, playing);
  }

  function stopPlay() {
    if (hlsInstance) { try { hlsInstance.destroy(); } catch (e) {} hlsInstance = null; }
    if (audio) { audio.pause(); audio.src = ''; }
    $('btn-toggle').textContent = '▶';
    playingUuid = null;
    $('player').classList.remove('show');
    notifyNowPlaying('', false);
  }

  function playStation(s) {
    stopPlay();
    var resolved = global.StreamRouter.resolve(s);
    var type = s.stream_type || resolved.type;
    $('player').classList.add('show');
    $('player-title').textContent = s.name || s.url;
    $('player-err').textContent = '';
    playingUuid = s.uuid;
    var title = s.name || s.url;

    if (type === 'hls' && window.Hls && Hls.isSupported()) {
      var hls = new Hls();
      hlsInstance = hls;
      hls.loadSource(resolved.url);
      hls.attachMedia(audio);
      hls.on(Hls.Events.MANIFEST_PARSED, function () { audio.play(); notifyNowPlaying(title, true); });
      hls.on(Hls.Events.ERROR, function (ev, data) {
        $('player-err').textContent = 'HLS 错误：' + (data.type || '');
        if (data.fatal && resolved.fallbackProxy) {
          hls.destroy();
          var hls2 = new Hls();
          hlsInstance = hls2;
          hls2.loadSource(resolved.fallbackProxy);
          hls2.attachMedia(audio);
          hls2.on(Hls.Events.MANIFEST_PARSED, function () { audio.play(); notifyNowPlaying(title, true); });
          hls2.on(Hls.Events.ERROR, function (e2, d2) { $('player-err').textContent = '播放失败（代理也失败）：' + (d2.type || ''); });
        }
      });
    } else {
      audio.src = resolved.url;
      audio.play().then(function () { notifyNowPlaying(title, true); }).catch(function () {
        if (resolved.fallbackProxy) {
          audio.src = resolved.fallbackProxy;
          audio.play().then(function () { notifyNowPlaying(title, true); }).catch(function () { $('player-err').textContent = tr('diagBad', { detail: tr('diagProxy') }); });
        } else {
          $('player-err').textContent = tr('diagBad', { detail: tr('diagProxy') });
        }
      });
    }
    $('btn-toggle').textContent = '⏸';
  }

  function togglePlay() {
    if (!playingUuid) return;
    if (audio.paused) audio.play().then(function () { notifyNowPlaying($('player-title').textContent, true); });
    else audio.pause();
    $('btn-toggle').textContent = audio.paused ? '▶' : '⏸';
    notifyNowPlaying($('player-title').textContent, !audio.paused);
  }

  // 原生锁屏/控制中心命令 → web audio（由 rw-bridge.js 转接）
  global.__rwAudioAction = function (action) {
    if (!audio || !playingUuid) return;
    switch (action) {
      case 'play': audio.play(); $('btn-toggle').textContent = '⏸'; notifyNowPlaying($('player-title').textContent, true); break;
      case 'pause': audio.pause(); $('btn-toggle').textContent = '▶'; notifyNowPlaying($('player-title').textContent, false); break;
      case 'stop': stopPlay(); break;
      case 'toggle': togglePlay(); break;
    }
  };

  // ── 体检（添加面板内，多行时只体检第一行）──
  function diagnoseCurrent() {
    var lines = $('in-url').value.split(/\r?\n/).map(function (l) { return l.trim(); });
    var line = lines.find(function (l) { return l && l.charAt(0) !== '#'; }) || '';
    // `名称,URL` 取逗号后 URL
    var comma = line.indexOf(',');
    var url = (comma > 0 ? line.substring(comma + 1) : line).trim();
    if (!/^https?:\/\//i.test(url)) return;
    var el = $('diag-inline');
    el.textContent = tr('diagChecking');
    global.StreamDiagnose.diagnose(url).then(function (r) {
      if (r.ok) {
        el.innerHTML = '<span class="ok">✓ ' + tr('diagOk', { format: r.format }) + '</span>';
      } else if (r.needProxy && !r.fatal) {
        el.innerHTML = '<span class="proxy">⚠ ' + tr('diagProxy') + ' · ' + (r.detail || '') + '</span>';
      } else {
        el.innerHTML = '<span class="bad">✗ ' + tr('diagBad', { detail: r.detail || tr('diagTimeout') }) + '</span>';
      }
    });
  }

  // ── 绑定 ──
  function init() {
    audio = $('audio');
    audio.addEventListener('ended', function () { $('btn-toggle').textContent = '▶'; });

    $('btn-add').onclick = function () {
      $('add-panel').classList.toggle('open');
      $('diag-inline').textContent = '';
    };
    $('btn-cancel').onclick = function () {
      $('add-panel').classList.remove('open');
      $('in-name').value = ''; $('in-url').value = ''; $('diag-inline').textContent = '';
    };
    $('btn-save').onclick = addStation;
    $('btn-diagnose').onclick = diagnoseCurrent;
    $('btn-import').onclick = function () { $('file-import').click(); };
    $('file-import').onchange = function (e) {
      if (e.target.files && e.target.files[0]) importFile(e.target.files[0]);
      e.target.value = '';
    };
    $('btn-sample').onclick = function () {
      loadSample('news'); loadSample('music');
    };
    $('btn-sample-news').onclick = function () { loadSample('news'); };
    $('btn-sample-music').onclick = function () { loadSample('music'); };
    $('btn-toggle').onclick = togglePlay;

    renderLibrary();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
