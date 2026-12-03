/**
 * 推荐页地区白名单：中文电台只保留「大陆 + 香港 + 澳门」。
 * 作用范围 = 推荐页 3 个网格栏目（猜你喜欢 / 本地热播 / 全球热播），展示前统一过闸，
 * 滤掉台湾、东南亚、北美等地的中文台（如中廣系列、警察廣播電臺、美国/加拿大中文台）。
 *
 * 判定规则（宽进严出，避免误伤）：
 *   1) 只对「确认为中文」的电台生效：language 以 Chinese 开头，或 languagecodes 含 zh/zho/chi/cmn/yue。
 *      非中文台、语言字段为空的台一律原样保留。
 *   2) 地区取 countrycode；为空时退回 country 英文名；两者都空 = 无法判定，保留不误伤。
 * 增改地区口径只需动 _ZH_REGION_WHITELIST。
 */
var _ZH_REGION_WHITELIST = { CN: 1, HK: 1, MO: 1 };
var _ZH_COUNTRY_NAMES = { 'china': 1, 'hong kong': 1, 'macao': 1, 'macau': 1 };

function _isChineseStation(s) {
    if (!s) return false;
    var lang = String(s.language || '').toLowerCase();
    if (/(^|[\s,;/|])chinese/.test(lang)) return true;
    var codes = String(s.languagecodes || '').toLowerCase();
    if (/(^|[\s,;/|])(zh|zho|chi|cmn|yue)([\s,;/|]|$)/.test(codes)) return true;
    // 兜底：两个语言字段都空时按台名判断（radiodns 源常缺 language，如「希望之声」）。
    // 要求「含汉字且不含假名/谚文」，避免把日文台（多带假名）、韩文台误判为中文。
    if (!lang.trim() && !codes.trim()) {
        var nm = String(s.name || s.station_name || '');
        if (/[\u4e00-\u9fff]/.test(nm) && !/[\u3040-\u30ff]/.test(nm) && !/[\uac00-\ud7af]/.test(nm)) return true;
    }
    return false;
}

function _filterChineseRegion(list) {
    if (!list || !list.length) return list || [];
    return list.filter(function(s) {
        if (!_isChineseStation(s)) return true;                 // 非中文台：不动
        var cc = String(s.countrycode || '').trim().toUpperCase();
        if (cc) return !!_ZH_REGION_WHITELIST[cc];
        var cn = String(s.country || '').trim().toLowerCase();
        if (cn) return !!_ZH_COUNTRY_NAMES[cn];
        return true;                                            // 地区未知：不误伤
    });
}

    /** 附近电台栏目：主标题只留栏目名；副标题 = 定位到的州省译名（未定位为空）（渲染与「数据到货后就地补齐」共用） */
    function _nearbySectionTitle(_t) {
        return _t('catNearbyStation');
    }
    function _nearbySectionSub(_t) {
        var stateName = (window.USER_LOCATION && window.USER_LOCATION.state_name) || '';
        if (!stateName) return '';
        var sNames = _t('stateNames') || {};
        var translated = sNames[stateName] || sNames[stateName.toLowerCase()] || stateName;
        // 1478：说明本栏只收录可播电台（北京全部 89 个里有 35 个当前离线，不列出来）
        return translated + ' · ' + _t('nearbyPlayableHint', '仅显示可播电台');
    }

    /** 当前分类：station-share.js 维护的是闭包变量 + getCurrentCategory()，window._currentCategory 不一定存在 */
    function _rwCurrentCategory() {
        try { if (typeof window.getCurrentCategory === 'function') return window.getCurrentCategory() || ''; } catch (e) {}
        return (typeof window._currentCategory === 'string') ? window._currentCategory : '';
    }

function _skeletonGrid(n) {
    var cells = '';
    for (var i = 0; i < n; i++) cells += '<div class="skeleton-grid-cell"></div>';
    return '<div class="skeleton-grid" aria-hidden="true">' + cells + '</div>';
}

function _recIcon(name) {
    var M = {
        sparkles: '<path d="M12 3l2 5 5 2-5 2-2 5-2-5-5-2 5-2z"/>',
        pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>',
        flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
        headphones: '<path d="M3 14v-2a9 9 0 0 1 18 0v2"/><path d="M3 14h3v6H5a2 2 0 0 1-2-2v-4zM21 14h-3v6h1a2 2 0 0 0 2-2v-4z"/>',
        radio: '<circle cx="12" cy="12" r="2"/><path d="M4.9 19.1a10 10 0 0 1 0-14.2M7.8 16.2a6 6 0 0 1 0-8.4M16.2 7.8a6 6 0 0 1 8.4 0M19.1 4.9a10 10 0 0 1 0 14.2"/>',
        plus: '<path d="M12 5v14M5 12h14"/>',
        star: '<path d="M12 3.5l2.6 5.2 5.8.9-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.6 9.6l5.8-.9z"/>'
    };
    return '<svg class="rec-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (M[name] || M.sparkles) + '</svg>';
}



/**
 * 1399：首页收藏栏目排序与收藏页排序设置保持一致——
 * 收藏页「全部电台」组有手动拖拽序（FavGroups 手动序）时按手动序，否则保持收藏自然序。
 */
function _favOrderedList() {
    var list = (Array.isArray(window.favorites) ? window.favorites : []).slice();
    try {
        if (window.FavGroups && typeof window.FavGroups.reorderByAllOrder === 'function') {
            list = window.FavGroups.reorderByAllOrder(list);
        }
    } catch (e) {}
    return list;
}

/**
 * 推荐页首栏目「我的收藏」就地刷新（2026-11-08 用户插入）：
 * 收藏变动（长按卡片/播放条星标）后只增删这一个栏目，不重绘整页。
 */
window._refreshRecommendFavSection = function() {
    try {
        if (_rwCurrentCategory() !== 'recommend') return;
        var content = document.querySelector('#pageHome .category-content');
        if (!content) return;
        var _t = window.t || function(k) { return k; };
        var favList = _favOrderedList(); // 1399：排序跟随收藏页排序设置
        var old = content.querySelector('.recommend-section[data-section-key="recommend-favorites"]');
        if (favList.length === 0) {
            if (old) old.remove();
            return;
        }
        var html = _buildListSectionHTML({
            icon: _recIcon('star'),
            title: _t('catFavorites'),
            sub: _t('catFavoritesSub'),
            sectionKey: 'recommend-favorites',
            defaultExpand: true,
            headerActionHtml: '<button type="button" class="rec-sec-edit" onclick="switchCategory(\'favorites\')">' + _t('secEdit', '编辑') + '</button>'
        });
        if (old) {
            var w1 = document.createElement('div');
            w1.innerHTML = html;
            old.replaceWith(w1.firstChild);
        } else {
            var w2 = document.createElement('div');
            w2.innerHTML = html;
            content.insertBefore(w2.firstChild, content.firstChild);
        }
        _setListSection('recommend-favorites', favList, favList.length);
    } catch (e) { /* 刷新失败不影响收藏操作本身 */ }
};

/** 推荐页「最近收听」就地刷新：从播放页/探索页回主页时更新，不动其他栏目 */
window._refreshRecommendRecentSection = function () {
    try {
        if (_rwCurrentCategory() !== 'recommend') return;
        var content = document.querySelector('#pageHome .category-content');
        if (!content) return;
        var _t = window.t || function (k, fb) { return fb || k; };
        var recentList = _recentPlayedStations();
        var old = content.querySelector('.recommend-section[data-section-key="recommend-recent"]');
        if (recentList.length === 0) {
            if (old) old.remove();
            return;
        }
        var html = _buildListSectionHTML({
            icon: _recIcon('headphones'),
            title: _t('catRecentPlayed', '最近收听'),
            sub: _t('catRecentPlayedSub', '按最近播放时间排序'),
            sectionKey: 'recommend-recent',
            defaultExpand: !content.querySelector('.recommend-section[data-section-key="recommend-favorites"]')
        });
        var wrap = document.createElement('div');
        wrap.innerHTML = html;
        var node = wrap.firstChild;
        if (old) {
            old.replaceWith(node);
        } else {
            var favSec = content.querySelector('.recommend-section[data-section-key="recommend-favorites"]');
            if (favSec && favSec.nextSibling) content.insertBefore(node, favSec.nextSibling);
            else content.insertBefore(node, content.firstChild);
        }
        _setListSection('recommend-recent', recentList, recentList.length);
    } catch (e) { /* 刷新失败不影响切页 */ }
};

    /** 最近收听：从 localStorage 历史映射到本地库台对象（去重、按时间倒序）。
     *  历史只有 station_id/name/url 等精简字段，卡片渲染需要完整台对象，
     *  因此按 id / url / 名称回查 window.stations，查不到时用历史字段就地构造可播放对象。 */
    function _recentPlayedStations() {
        var raw;
        try { raw = JSON.parse(localStorage.getItem('brListeningHistory') || '[]'); }
        catch (e) { return []; }
        if (!Array.isArray(raw) || !raw.length) return [];
        var pool = window.stations || [];
        function findStation(h) {
            var sid = String(h.station_id != null ? h.station_id : '');
            var hurl = h.url_resolved || (window.resolveStreamUrl && window.resolveStreamUrl(h)) || h.url || '';
            var nm = String(h.name || h.station_name || '');
            for (var i = 0; i < pool.length; i++) {
                var s = pool[i];
                if (sid && (String(s.station_uuid) === sid || String(s.id) === sid || String(s.station_id || '') === sid)) return s;
                if (hurl && (s.url_resolved === hurl || s.url === hurl || s.r === hurl)) return s;
                if (nm && s.name === nm) return s;
            }
            return null;
        }
        var seen = {};
        var out = [];
        raw.slice().sort(function (a, b) { return (b._t || 0) - (a._t || 0); }).forEach(function (h) {
            var base = findStation(h);
            var key = base ? String(base.station_uuid || base.id || base.url || base.name)
                           : String(h.station_id || h.url_resolved || h.name);
            if (!key || seen[key]) return;
            seen[key] = 1;
            if (base) { out.push(base); return; }
            var st = {
                name: h.name || h.station_name || '',
                url: h.url_resolved || h.url || '',
                url_resolved: h.url_resolved || h.url || '',
                station_uuid: String(h.station_id || ''),
                favicon: h.favicon || '',
                countrycode: h.countrycode || '',
                country: h.country || ''
            };
            if (st.name && st.url) out.push(st);
        });
        return out;
    }

    // ===== 电台工坊：本地三段推荐（猜你喜欢 / 场景歌单 / 附近电台）=====
    // 全部数据来自 window.stations（本地库）与 localStorage（历史/收藏/选择），
    // 不触发任何云端定位、云端策展或 /recommend 请求。
    var RW_GUESS_MAX = 12;
    var RW_SCENE_MAX = 12;
    var RW_NEARBY_MAX = 24;
    var RW_GUESS_SALT_KEY = 'rwGuessSalt';
    var RW_SCENE_KEY = 'rwSceneKey';
    var RW_SCENE_AUTO = 'auto';
    var RW_NEARBY_COUNTRY_KEY = 'rwNearbyCountry';
    var RW_NEARBY_STATE_KEY = 'rwNearbyState';
    var RW_NEARBY_AUTO = 'auto';
    var RW_SCENE_POLL_MS = 60000;
    var RW_NEARBY_RESOLVED_KEY = 'rwNearbyResolved';
    var RW_NEARBY_TTL_MS = 30 * 60 * 1000;

    var RW_STOP_TAGS = {
        radio: 1, music: 1, online: 1, fm: 1, station: 1, live: 1,
        the: 1, and: 1, www: 1, com: 1, org: 1, net: 1, http: 1, https: 1
    };

    var RW_LOCAL_SCENES = [
        { key: 'morning', pattern: /news|talk|information|current|weather|traffic|新闻|资讯|谈话/i },
        { key: 'light', pattern: /ambient|acoustic|soft|piano|chill|轻音乐|舒缓/i },
        { key: 'work', pattern: /instrumental|electronic|focus|study|classical|古典|专注/i },
        { key: 'commute', pattern: /pop|dance|hit|top 40|rock|流行|摇滚/i },
        { key: 'afternoon', pattern: /jazz|blues|soul|lounge|爵士|蓝调/i },
        { key: 'evening', pattern: /variety|entertainment|culture|comedy|world|文化|娱乐/i },
        { key: 'reading', pattern: /classical|instrumental|piano|soundtrack|古典|钢琴/i },
        { key: 'night', pattern: /sleep|meditation|calm|quiet|relax|ambient|夜|助眠/i }
    ];

    function _rwT(key, fallback) {
        try {
            var v = (typeof window.t === 'function') ? window.t(key) : '';
            return (v && v !== key) ? v : fallback;
        } catch (e) { return fallback; }
    }

    function _rwLocalPool() {
        var pool = Array.isArray(window.stations) ? window.stations : [];
        return pool.filter(function (s) {
            if (!s || !(s.name || s.station_name)) return false;
            try { return !!resolveStreamUrl(s); } catch (e) { return !!(s.url_resolved || s.url); }
        });
    }

    function _rwKey(s) {
        if (!s) return '';
        return String(s.station_uuid || s.stationuuid || s.uuid || s.id || s.url_resolved || s.url || s.name || '').toLowerCase();
    }

    function _rwHash(str) {
        var h = 0;
        str = String(str || '');
        for (var i = 0; i < str.length; i++) { h = ((h << 5) - h + str.charCodeAt(i)) | 0; }
        return Math.abs(h);
    }

    function _rwScore(s) {
        var q = Number(s.quality_score) || 0;
        var c = Number(s.clickcount) || 0;
        var langBonus = 0;
        try {
            var cw = String(window.currentLanguage || '').toLowerCase();
            if (cw && cw !== 'all' && cw !== 'recommend' && cw !== 'favorites') {
                var lang = String(s.language || s.languagecodes || '').toLowerCase();
                if (lang.indexOf(cw) >= 0) langBonus = 2;
            }
        } catch (e) {}
        return q / 25 + Math.min(4, c / 1000) + langBonus + ((s.lastcheckok === true || s.lastcheckok === 1) ? 0.5 : 0);
    }

    function _rwTokens(s) {
        if (!s) return [];
        var raw = [s.tags, s.language, s.languagecodes, s.country, s.countrycode, s.state]
            .filter(Boolean).join(' ').toLowerCase();
        var parts = raw.split(/[,;\s|/]+/);
        var seen = {};
        var out = [];
        parts.forEach(function (t) {
            t = t.replace(/[^a-z0-9\u4e00-\u9fff]/g, '');
            if (t.length < 2 || RW_STOP_TAGS[t] || seen[t]) return;
            seen[t] = 1;
            out.push(t);
        });
        return out;
    }

    function _rwFindLocalStation(h) {
        if (!h) return null;
        var pool = _rwLocalPool();
        var sid = String(h.station_id != null ? h.station_id : (h.stationuuid || h.uuid || ''));
        var url = String(h.url_resolved || h.url || h.r || '');
        var name = String(h.name || h.station_name || '');
        for (var i = 0; i < pool.length; i++) {
            var s = pool[i];
            if (sid && (String(s.station_uuid) === sid || String(s.stationuuid || '') === sid || String(s.id || '') === sid)) return s;
            if (url && (s.url_resolved === url || s.url === url || s.r === url)) return s;
            if (name && (s.name === name || s.station_name === name)) return s;
        }
        return null;
    }

    function _rwTasteWeights() {
        var weights = {};
        function add(s, w) {
            if (!s) return;
            _rwTokens(s).forEach(function (t) { weights[t] = (weights[t] || 0) + w; });
        }
        try {
            var favs = Array.isArray(window.favorites) ? window.favorites : [];
            favs.forEach(function (f) { add(_rwFindLocalStation(f) || f, 3); });
            var hist = JSON.parse(localStorage.getItem('brListeningHistory') || '[]');
            if (Array.isArray(hist)) {
                var used = {};
                hist.forEach(function (h) {
                    var base = _rwFindLocalStation(h);
                    if (!base) return;
                    var k = _rwKey(base);
                    if (used[k]) return;
                    used[k] = 1;
                    var dur = Number(h.duration) || 0;
                    add(base, 1 + Math.min(2, dur / 600000));
                });
            }
        } catch (e) {}
        return weights;
    }

    function _rwGuessSub() {
        var weights = _rwTasteWeights();
        return Object.keys(weights).length
            ? _rwT('rwGuessLocalSub', '按本地收听与收藏口味推荐')
            : _rwT('rwGuessHotSub', '按本地库热度推荐');
    }

    function _rwGuessStations() {
        var pool = _rwLocalPool();
        if (!pool.length) return [];
        var weights = _rwTasteWeights();
        var salt = 0;
        try { salt = parseInt(localStorage.getItem(RW_GUESS_SALT_KEY) || '0', 10) || 0; } catch (e) {}
        var excluded = {};
        try {
            (Array.isArray(window.favorites) ? window.favorites : []).forEach(function (s) { excluded[_rwKey(s)] = 1; });
            _recentPlayedStations().slice(0, 8).forEach(function (s) { excluded[_rwKey(s)] = 1; });
        } catch (e) {}
        var scored = pool.map(function (s) {
            var overlap = 0;
            _rwTokens(s).forEach(function (t) { overlap += weights[t] || 0; });
            var noise = (_rwHash(_rwKey(s) + '#' + salt) % 100) / 100 * 1.2;
            return { s: s, key: _rwKey(s), score: _rwScore(s) + overlap * 4 + noise };
        }).sort(function (a, b) { return b.score - a.score; });
        var fresh = scored.filter(function (x) { return !excluded[x.key]; });
        var chosen = fresh.length >= 8 ? fresh : scored;
        return chosen.slice(0, RW_GUESS_MAX).map(function (x) { return x.s; });
    }

    function _rwCurrentSceneKey() {
        var key = '';
        try { key = localStorage.getItem(RW_SCENE_KEY) || ''; } catch (e) {}
        // 自动模式：按当前时段选场景（用户点「自动」或从未手动选过时）
        if (key === RW_SCENE_AUTO || !key) {
            var h = new Date().getHours();
            if (h >= 5 && h < 9) return 'morning';
            if (h >= 9 && h < 12) return 'light';
            if (h >= 12 && h < 14) return 'commute';
            if (h >= 14 && h < 18) return 'afternoon';
            if (h >= 18 && h < 22) return 'evening';
            return 'night';
        }
        if (RW_LOCAL_SCENES.some(function (sc) { return sc.key === key; })) return key;
        // 存储了非法值：兜底回自动
        var hh = new Date().getHours();
        if (hh >= 5 && hh < 9) return 'morning';
        if (hh >= 9 && hh < 12) return 'light';
        if (hh >= 12 && hh < 14) return 'commute';
        if (hh >= 14 && hh < 18) return 'afternoon';
        if (hh >= 18 && hh < 22) return 'evening';
        return 'night';
    }

    function _rwSceneIsAuto() {
        var key = '';
        try { key = localStorage.getItem(RW_SCENE_KEY) || ''; } catch (e) {}
        return !key || key === RW_SCENE_AUTO;
    }

    function _rwSceneByKey(key) {
        for (var i = 0; i < RW_LOCAL_SCENES.length; i++) {
            if (RW_LOCAL_SCENES[i].key === key) return RW_LOCAL_SCENES[i];
        }
        return RW_LOCAL_SCENES[0];
    }

    function _rwSceneText(s) {
        return [s.tags, s.name, s.station_name, s.language, s.country].filter(Boolean).join(' ');
    }

    function _rwSceneStations(key) {
        var scene = _rwSceneByKey(key || _rwCurrentSceneKey());
        var pool = _rwLocalPool();
        var matched = pool.filter(function (s) { return scene.pattern.test(_rwSceneText(s)); });
        matched.sort(function (a, b) { return _rwScore(b) - _rwScore(a); });
        var top = pool.slice().sort(function (a, b) { return _rwScore(b) - _rwScore(a); });
        var out = [];
        var seen = {};
        function push(s) {
            var k = _rwKey(s);
            if (!k || seen[k]) return;
            seen[k] = 1;
            out.push(s);
        }
        matched.forEach(push);
        if (out.length < 6) top.forEach(push);
        return out.slice(0, RW_SCENE_MAX);
    }

    function _rwSceneLabel(key) {
        try {
            if (typeof window.tPlaylist === 'function') {
                var v = window.tPlaylist(key);
                if (v && v !== key) return v;
            }
        } catch (e) {}
        var map = { morning: '晨间唤醒', light: '上午轻语', work: '专注工作', commute: '通勤路上', afternoon: '下午陪伴', evening: '晚间放松', reading: '静心阅读', night: '睡前放松' };
        return map[key] || key;
    }

    function _rwSceneDesc(key) {
        if (key === RW_SCENE_AUTO) return _rwT('rwSceneAutoSub', '按时段自动 · 本地标签匹配');
        try {
            if (typeof window.tPlaylist === 'function') {
                var v = window.tPlaylist(key + 'Desc');
                if (v && v !== key + 'Desc') return v;
            }
        } catch (e) {}
        return _rwT('rwSceneLocalSub', '本地标签匹配');
    }

    function _rwSceneSub(key) {
        if (key === RW_SCENE_AUTO) {
            // 自动模式：副标题同时显示「实际生效的场景 + 自动说明」
            var eff = _rwCurrentSceneKey();
            return _rwSceneLabel(eff) + ' · ' + _rwT('rwSceneAutoSub', '按时段自动 · 本地标签匹配');
        }
        return _rwSceneLabel(key) + ' · ' + _rwT('rwSceneLocalSub', '本地标签匹配');
    }

    function _rwScenePickerHTML(current) {
        var isAuto = _rwSceneIsAuto();
        var html = '<div class="rw-scene-picker">';
        html += '<button type="button" class="rw-scene-chip' + (isAuto ? ' active' : '') + '" data-scene="' + RW_SCENE_AUTO + '"'
            + ' title="' + _escapeHtml(_rwT('rwSceneAuto', '自动')) + '" onclick="event.stopPropagation();window._rwSetScene(\'' + RW_SCENE_AUTO + '\')">'
            + _escapeHtml(_rwT('rwSceneAuto', '自动')) + '</button>';
        RW_LOCAL_SCENES.forEach(function (sc) {
            var active = !isAuto && sc.key === current;
            html += '<button type="button" class="rw-scene-chip' + (active ? ' active' : '') + '" data-scene="' + sc.key + '"'
                + ' title="' + _escapeHtml(_rwSceneLabel(sc.key)) + '" onclick="event.stopPropagation();window._rwSetScene(\'' + sc.key + '\')">'
                + _escapeHtml(_rwSceneLabel(sc.key).replace(/^[^\s]+\s/, '')) + '</button>';
        });
        return html + '</div>';
    }

    function _rwCountryLabel(code, fallback) {
        try {
            var names = (typeof window.t === 'function') ? window.t('countryNames') : null;
            if (names && names[code]) return names[code];
        } catch (e) {}
        return fallback || code;
    }

    function _rwStateLabel(name) {
        try {
            var names = (typeof window.t === 'function') ? window.t('stateNames') : null;
            if (names && names[name]) return names[name];
        } catch (e) {}
        return name || '';
    }

    function _rwNearbyRegions() {
        var byCC = {};
        _rwLocalPool().forEach(function (s) {
            var cc = String(s.countrycode || s.country || '').toUpperCase().trim();
            if (!cc) return;
            if (!byCC[cc]) byCC[cc] = { code: cc, name: s.country || cc, count: 0, states: {} };
            byCC[cc].count++;
            var st = String(s.state || '').trim();
            if (st) byCC[cc].states[st] = (byCC[cc].states[st] || 0) + 1;
        });
        return Object.keys(byCC).map(function (cc) {
            var r = byCC[cc];
            r.stateList = Object.keys(r.states).sort(function (a, b) { return r.states[b] - r.states[a]; });
            return r;
        }).sort(function (a, b) { return b.count - a.count; });
    }

    function _rwAutoResolveCached() {
        try {
            var raw = localStorage.getItem(RW_NEARBY_RESOLVED_KEY);
            if (!raw) return null;
            var d = JSON.parse(raw);
            if (!d || !d.ts) return null;
            if (Date.now() - d.ts > RW_NEARBY_TTL_MS) return null;
            return { cc: String(d.cc || '').toUpperCase(), state: String(d.state || ''), source: d.source || 'hot' };
        } catch (e) { return null; }
    }

    function _rwAutoResolveInstant() {
        // 同步即时推断（GPS 前）：设备语言码 → 国家；匹配不到本地库就用库内台数最多的国家兜底
        var cc = '';
        try {
            var lang = String(navigator.language || navigator.userLanguage || '').toUpperCase();
            var m = lang.match(/^([A-Z]{2})/);
            if (m) cc = m[1];
        } catch (e) {}
        var regions = _rwNearbyRegions();
        var found = null;
        for (var i = 0; i < regions.length; i++) if (regions[i].code === cc) { found = regions[i]; break; }
        if (found) return { cc: found.code, state: '', source: 'lang' };
        var top = regions[0] || null;
        return { cc: top ? top.code : '', state: '', source: 'hot' };
    }

    var _rwNearbyLocating = false;

    function _rwGetGpsPosition() {
        return new Promise(function (resolve, reject) {
            var cap = window.Capacitor;
            var g = cap && cap.Plugins && cap.Plugins.Geolocation;
            if (g && typeof g.getCurrentPosition === 'function') {
                g.getCurrentPosition({ timeout: 10000, enableHighAccuracy: false })
                    .then(function (p) { resolve({ lat: p.coords.latitude, lng: p.coords.longitude }); })
                    .catch(reject);
                return;
            }
            if (typeof navigator !== 'undefined' && navigator.geolocation && navigator.geolocation.getCurrentPosition) {
                navigator.geolocation.getCurrentPosition(
                    function (p) { resolve({ lat: p.coords.latitude, lng: p.coords.longitude }); },
                    reject,
                    { timeout: 10000, enableHighAccuracy: false }
                );
                return;
            }
            reject(new Error('no geolocation'));
        });
    }

    function _rwReverseGeocode(lat, lng) {
        var url = 'https://nominatim.openstreetmap.org/reverse?format=json&accept-language=zh&lat='
            + encodeURIComponent(lat) + '&lon=' + encodeURIComponent(lng);
        return fetch(url)
            .then(function (r) { return (r && r.ok) ? r.json() : null; })
            .then(function (d) {
                if (!d || !d.address) return { cc: '', state: '' };
                var a = d.address;
                var cc = String(a.country_code || '').toUpperCase();
                var state = String(a.state || a.province || a.county || a.city || '').trim();
                return { cc: cc, state: state };
            })
            .catch(function () { return { cc: '', state: '' }; });
    }

    function _rwRunNearbyAutoLocate() {
        if (_rwNearbyLocating) return;
        if (_rwCurrentCategory() !== 'recommend') return;
        _rwNearbyLocating = true;
        _rwGetGpsPosition().then(function (coords) {
            if (!coords) { _rwNearbyLocating = false; return; }
            return _rwReverseGeocode(coords.lat, coords.lng).then(function (geo) {
                _rwNearbyLocating = false;
                if (!geo || !geo.cc) return;
                var cur = _rwNearbySelection();
                if (cur.manual) return; // 用户已手动选国家，不覆盖
                try {
                    localStorage.setItem(RW_NEARBY_RESOLVED_KEY, JSON.stringify({ cc: geo.cc, state: geo.state || '', source: 'gps', ts: Date.now() }));
                } catch (e) {}
                if (_rwCurrentCategory() !== 'recommend') return;
                var s2 = _rwNearbySelection();
                _rwApplySection('recommend-nearby-station', _rwNearbyStations(s2), _rwNearbySub(s2));
            });
        }).catch(function () { _rwNearbyLocating = false; });
    }

    // 系统语言码（ISO 639-1）：navigator.language → 'zh-CN'→'zh'；用于「本语种电台」维度
    function _rwSystemLangCode() {
        try {
            var list = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language, navigator.userLanguage];
            var raw = String((list && (list[0] || list[1])) || '').toLowerCase();
            var m = raw.match(/^([a-z]{2})/);
            return m ? m[1] : '';
        } catch (e) { return ''; }
    }

    var _RW_LANG_NAMES = {
        en: '英语', zh: '中文', es: '西语', fr: '法语', de: '德语',
        nl: '荷兰语', ar: '阿拉伯语', it: '意大利语', hi: '印地语',
        ja: '日语', ko: '韩语', ru: '俄语', pt: '葡语'
    };

    function _rwLangLabel(code) {
        code = String(code || '').toLowerCase();
        return _RW_LANG_NAMES[code] || (code ? code : '');
    }

    function _rwNearbySelection() {
        var lang = _rwSystemLangCode();
        var regions = _rwNearbyRegions();
        var cc = '', st = '', manual = false, auto = false;
        try {
            cc = String(localStorage.getItem(RW_NEARBY_COUNTRY_KEY) || '');
            st = String(localStorage.getItem(RW_NEARBY_STATE_KEY) || '');
            manual = !!cc;
        } catch (e) {}
        var source = '';
        if (!manual) {
            auto = true;
            var cached = _rwAutoResolveCached();
            var resolved = cached || _rwAutoResolveInstant();
            cc = resolved.cc; st = resolved.state; source = resolved.source;
            if (!cached) _rwRunNearbyAutoLocate(); // 无新鲜缓存 → 异步 GPS 升级
        } else {
            source = 'manual';
        }
        var region = null;
        for (var i = 0; i < regions.length; i++) if (regions[i].code === cc) { region = regions[i]; break; }
        if (!region && !cc) { region = regions[0] || null; cc = region ? region.code : ''; }
        if (region && st && st !== '__all__' && region.stateList.indexOf(st) < 0) st = '';
        return { cc: cc, state: st, lang: lang, regions: regions, region: region, auto: auto, manual: manual, source: source || (manual ? 'manual' : (cc ? 'lang' : 'hot')) };
    }

    function _rwNearbyStations(sel) {
        sel = sel || _rwNearbySelection();
        var pool = _rwLocalPool();
        // 本语种电台：系统语言码命中 languagecodes / language（按逗号分隔的语言列表）
        function langHit(s) {
            if (!sel.lang) return false;
            var hay = (String(s.languagecodes || '').toLowerCase() + ' ' + String(s.language || '').toLowerCase());
            return hay.split(/[,;\s]+/).some(function (c) { return c === sel.lang; });
        }
        var langPool = [];
        if (sel.lang) langPool = pool.filter(langHit);
        // 定位国家电台：按 sel.cc 过滤
        var countryPool = [];
        if (sel.cc) {
            countryPool = pool.filter(function (s) {
                return String(s.countrycode || s.country || '').toUpperCase().trim() === sel.cc;
            });
            if (sel.state && sel.state !== '__all__') {
                var picked = countryPool.filter(function (s) { return String(s.state || '').indexOf(sel.state) >= 0; });
                var rest = countryPool.filter(function (s) { return String(s.state || '').indexOf(sel.state) < 0; });
                countryPool = picked.concat(rest); // 省州优先 + 本国补足
            }
        }
        // 并集：本语种 ∪ 本国；去重后按语种命中优先、质量分排序
        var seen = {};
        var merged = [];
        langPool.forEach(function (s) { var k = _rwKey(s); if (!k || seen[k]) return; seen[k] = 1; merged.push({ s: s, lang: 1 }); });
        countryPool.forEach(function (s) { var k = _rwKey(s); if (!k || seen[k]) return; seen[k] = 1; merged.push({ s: s, lang: 0 }); });
        merged.sort(function (a, b) {
            if (a.lang !== b.lang) return b.lang - a.lang; // 本语种在前
            return _rwScore(b.s) - _rwScore(a.s);
        });
        var out = merged.map(function (x) { return x.s; });
        // 兜底：并集为空（如库内无该国家且无该语种）→ 退回全库质量分，避免栏目消失
        if (!out.length) out = pool.slice().sort(function (a, b) { return _rwScore(b) - _rwScore(a); });
        return out.slice(0, RW_NEARBY_MAX);
    }

    function _rwNearbySourceTag(sel) {
        sel = sel || _rwNearbySelection();
        if (sel.manual) return _rwT('rwNearbyLocalSub', '本地库地区筛选');
        switch (sel.source) {
            case 'gps': return _rwT('rwNearbyGpsSub', 'GPS 定位');
            case 'lang': return _rwT('rwNearbyLangSub', '语言推断');
            case 'hot': return _rwT('rwNearbyHotSub', '热门国家兜底');
            default: return _rwT('rwNearbyLocalSub', '本地库地区筛选');
        }
    }

    function _rwNearbySub(sel) {
        sel = sel || _rwNearbySelection();
        var label = sel.region ? _rwCountryLabel(sel.region.code, sel.region.name) : '';
        if (sel.state && sel.state !== '__all__') label += ' · ' + _rwStateLabel(sel.state);
        else if (label) label += ' · ' + _rwT('exploreStateNation', '全国');
        var langLabel = sel.lang ? _rwLangLabel(sel.lang) : '';
        return (label ? label + ' · ' : '') + _rwNearbySourceTag(sel) + (langLabel ? ' · ' + langLabel + '电台' : '');
    }

    function _rwStateOptionsHTML(region, current) {
        var html = '<option value="__all__"' + (!current || current === '__all__' ? ' selected' : '') + '>'
            + _escapeHtml(_rwT('exploreStateNation', '全国')) + '</option>';
        if (region) {
            region.stateList.forEach(function (st) {
                html += '<option value="' + _escapeHtml(st) + '"' + (current === st ? ' selected' : '') + '>'
                    + _escapeHtml(_rwStateLabel(st)) + '</option>';
            });
        }
        return html;
    }

    function _rwNearbyPickerHTML(sel) {
        var autoSelected = sel.auto && !sel.manual; // 自动定位模式：高亮「自动定位」项
        var html = '<div class="rw-nearby-picker">';
        html += '<select id="rwNearbyCountry" class="rw-nearby-select" onclick="event.stopPropagation()" onchange="event.stopPropagation();window._rwSetNearbyCountry(this.value)">';
        html += '<option value="' + RW_NEARBY_AUTO + '"' + (autoSelected ? ' selected' : '') + '>'
            + _escapeHtml(_rwT('rwNearbyAuto', '自动定位')) + '</option>';
        sel.regions.forEach(function (r) {
            html += '<option value="' + _escapeHtml(r.code) + '"' + (!autoSelected && r.code === sel.cc ? ' selected' : '') + '>'
                + _escapeHtml(_rwCountryLabel(r.code, r.name)) + '</option>';
        });
        html += '</select>';
        html += '<select id="rwNearbyState" class="rw-nearby-select" onclick="event.stopPropagation()" onchange="event.stopPropagation();window._rwSetNearbyState(this.value)">'
            + _rwStateOptionsHTML(sel.region, sel.state) + '</select>';
        return html + '</div>';
    }

    function _rwApplySection(key, list, sub, desc) {
        _setListSection(key, list, list.length);
        var sec = _recommendSectionEl(key);
        if (!sec) return;
        var titleEl = sec.querySelector('.serif-group-title');
        if (titleEl && sub) {
            var subEl = titleEl.querySelector('.serif-group-title-sub');
            if (!subEl) {
                subEl = document.createElement('span');
                subEl.className = 'serif-group-title-sub';
                titleEl.appendChild(subEl);
            }
            subEl.textContent = sub;
        }
        if (desc) {
            var descEl = sec.querySelector('.playlist-hero-desc');
            if (descEl) descEl.textContent = desc;
        }
    }

    window._rwSetScene = function (key) {
        if (key !== RW_SCENE_AUTO && !RW_LOCAL_SCENES.some(function (sc) { return sc.key === key; })) return;
        try { localStorage.setItem(RW_SCENE_KEY, key || RW_SCENE_AUTO); } catch (e) {}
        document.querySelectorAll('.rw-scene-chip').forEach(function (btn) {
            var d = btn.getAttribute('data-scene');
            var wantAuto = key === RW_SCENE_AUTO;
            var active = wantAuto ? d === RW_SCENE_AUTO : (!wantAuto && d === key);
            btn.classList.toggle('active', active);
        });
        // 自动模式下实际渲染的是当前时段对应的场景
        var effKey = (key === RW_SCENE_AUTO) ? _rwCurrentSceneKey() : key;
        _rwApplySection('recommend-playlist', _rwSceneStations(effKey), _rwSceneSub(key), _rwSceneDesc(key));
    };

    window._rwSetNearbyCountry = function (cc) {
        var manual = cc && cc !== RW_NEARBY_AUTO;
        try {
            localStorage.setItem(RW_NEARBY_COUNTRY_KEY, manual ? cc : '');
            localStorage.setItem(RW_NEARBY_STATE_KEY, '');
            if (!manual) {
                // 切回自动：清掉手动覆盖，重新走 GPS 自动定位
                _rwRunNearbyAutoLocate();
            }
        } catch (e) {}
        var sel = _rwNearbySelection();
        var stateSel = document.getElementById('rwNearbyState');
        if (stateSel) stateSel.innerHTML = _rwStateOptionsHTML(sel.region, '');
        _rwApplySection('recommend-nearby-station', _rwNearbyStations(sel), _rwNearbySub(sel));
    };

    window._rwSetNearbyState = function (st) {
        try { localStorage.setItem(RW_NEARBY_STATE_KEY, st || ''); } catch (e) {}
        var sel = _rwNearbySelection();
        _rwApplySection('recommend-nearby-station', _rwNearbyStations(sel), _rwNearbySub(sel));
    };

    window._rwShuffleGuess = function () {
        var salt = 0;
        try { salt = (parseInt(localStorage.getItem(RW_GUESS_SALT_KEY) || '0', 10) || 0) + 1; } catch (e) {}
        try { localStorage.setItem(RW_GUESS_SALT_KEY, String(salt)); } catch (e) {}
        _rwApplySection('recommend-personal', _rwGuessStations(), _rwGuessSub());
    };

    window._rwRefreshLocalRecommendSections = function () {
        if (_rwCurrentCategory() !== 'recommend') return;
        try { _rwApplySection('recommend-personal', _rwGuessStations(), _rwGuessSub()); } catch (e) {}
        try {
            var sk = _rwCurrentSceneKey();
            _rwApplySection('recommend-playlist', _rwSceneStations(sk), _rwSceneSub(sk), _rwSceneDesc(sk));
        } catch (e) {}
        try {
            var ns = _rwNearbySelection();
            _rwApplySection('recommend-nearby-station', _rwNearbyStations(ns), _rwNearbySub(ns));
        } catch (e) {}
    };

    // 场景歌单：停留期间跨时段自动刷新（仅自动模式）。
    // 每 RW_SCENE_POLL_MS 检查一次当前时段，变化时只重绘场景栏，不动其他栏目。
    var _rwScenePollTimer = 0;
    var _rwScenePollLast = '';

    function _rwStartSceneAutoPoll() {
        if (_rwScenePollTimer) return;
        _rwScenePollLast = _rwCurrentSceneKey();
        _rwScenePollTimer = setInterval(function () {
            try {
                if (_rwCurrentCategory() !== 'recommend') return;
                if (!_rwSceneIsAuto()) return; // 手动锁定场景时不自动切换
                var cur = _rwCurrentSceneKey();
                if (cur === _rwScenePollLast) return;
                _rwScenePollLast = cur;
                _rwApplySection('recommend-playlist', _rwSceneStations(cur), _rwSceneSub(RW_SCENE_AUTO), _rwSceneDesc(RW_SCENE_AUTO));
            } catch (e) {}
        }, RW_SCENE_POLL_MS);
    }

    window._rwStartSceneAutoPoll = _rwStartSceneAutoPoll;

function _renderRecommendPage(container) {
        var _t = window.t || function(k) { return k; };
        var html = '<div class="category-content">';

        // 电台工坊（本地库形态）：推荐页 = 收藏 / 最近收听 / 猜你喜欢 / 场景歌单 / 附近电台。
        // 后三栏全部由本地库 + localStorage 生成；无云端定位、无云端策展请求。

        // -1. 我的收藏（列表型逐步展开，含全部收藏；首屏 12 + 显示更多每次 24）
        var _favList = _favOrderedList();
        if (_favList.length > 0) {
            html += _buildListSectionHTML({
                icon: _recIcon('star'),
                title: _t('catFavorites'),
                sub: _t('catFavoritesSub'),
                sectionKey: 'recommend-favorites',
                defaultExpand: true,
                headerActionHtml: '<button type="button" class="rec-sec-edit" onclick="switchCategory(\'favorites\')">' + _t('secEdit', '编辑') + '</button>'
            });
        }

        // 0. 最近收听（列表型：按播放时间倒序，无历史时整栏不渲染）
        var _recentList = _recentPlayedStations();
        if (_recentList.length > 0) {
            html += _buildListSectionHTML({
                icon: _recIcon('headphones'),
                title: _t('catRecentPlayed', '最近收听'),
                sub: _t('catRecentPlayedSub', '按最近播放时间排序'),
                sectionKey: 'recommend-recent',
                defaultExpand: _favList.length === 0
            });
        }

        // 1. 猜你喜欢：历史/收藏口味权重 + 本地质量分；换一批只改本地 salt
        var _guessList = _rwGuessStations();
        if (_guessList.length > 0) {
            html += _buildListSectionHTML({
                icon: _recIcon('sparkles'),
                title: _t('recommendPersonal', '猜你喜欢'),
                sub: _rwGuessSub(),
                sectionKey: 'recommend-personal',
                defaultExpand: _favList.length === 0 && _recentList.length === 0,
                headerActionHtml: '<button type="button" class="rec-sec-edit" onclick="event.stopPropagation();window._rwShuffleGuess()">'
                    + _rwT('rwShuffleGuess', '换一批') + '</button>'
            });
        }

        // 2. 场景歌单：本地 tags 聚合；场景切换按钮就地重绘
        var _sceneKey = _rwCurrentSceneKey();
        var _sceneAuto = _rwSceneIsAuto();
        var _sceneList = _rwSceneStations(_sceneKey);
        if (_sceneList.length > 0) {
            html += _buildListSectionHTML({
                icon: _recIcon('radio'),
                title: _t('pureSrcScene', '场景歌单'),
                sub: _rwSceneSub(_sceneAuto ? RW_SCENE_AUTO : _sceneKey),
                desc: _rwSceneDesc(_sceneAuto ? RW_SCENE_AUTO : _sceneKey),
                sectionKey: 'recommend-playlist',
                defaultExpand: _favList.length === 0 && _recentList.length === 0 && _guessList.length === 0,
                headerActionHtml: _rwScenePickerHTML(_sceneAuto ? RW_SCENE_AUTO : _sceneKey)
            });
        }

        // 3. 附近电台：默认自动定位（GPS 逆地理 → 语言码 → 热门国家兜底），可手动切国家/省州
        var _nearbySel = _rwNearbySelection();
        var _nearbyList = _rwNearbyStations(_nearbySel);
        if (_nearbyList.length > 0) {
            html += _buildListSectionHTML({
                icon: _recIcon('pin'),
                title: _t('catNearbyStation', '附近电台'),
                sub: _rwNearbySub(_nearbySel),
                sectionKey: 'recommend-nearby-station',
                defaultExpand: _favList.length === 0 && _recentList.length === 0 && _guessList.length === 0 && _sceneList.length === 0,
                headerActionHtml: _rwNearbyPickerHTML(_nearbySel)
            });
        }

        html += _buildConnectivityHTML();
        html += '</div>';
        container.innerHTML = html;
        _bindCategoryItemEvents(container);

        // 推荐页手风琴折叠（V5：新增三栏后重置折叠状态，避免旧 V4 状态与新栏目错位）
        _enableAccordion(container, 'brRecommendCollapsedV5', true);

        // 本地数据的列表型栏目：登记数据并渲染首屏
        if (_favList.length > 0) {
            _setListSection('recommend-favorites', _favList, _favList.length);
        }
        if (_recentList.length > 0) {
            _setListSection('recommend-recent', _recentList, _recentList.length);
        }
        if (_guessList.length > 0) {
            _setListSection('recommend-personal', _guessList, _guessList.length);
        }
        if (_sceneList.length > 0) {
            _setListSection('recommend-playlist', _sceneList, _sceneList.length);
        }
        if (_nearbyList.length > 0) {
            _setListSection('recommend-nearby-station', _nearbyList, _nearbyList.length);
        }

        // 场景歌单：自动模式下启动跨时段自动刷新（手动锁定则不动）
        try { _rwStartSceneAutoPoll(); } catch (e) {}

    }



    // ================= 推荐页通用常量 =================
    var RECOMMEND_GRID_MAX = 12;  // 推荐页网格栏目（猜你喜欢/本地热播/全球热播）条数上限
    var RECOMMEND_PLAYLIST_MAX = 12;  // 推荐页「场景歌单」一栏的电台总数上限（不提供「显示更多」）
    var NEARBY_MAX = 200;    // 附近电台加载上限（1477：由 90 提到 200，配合 /stations/nearby 全量）
    var HOT_MAX = 30;        // 热播上限：本地热播/全球热播的栏目与"查看全部"列表均不超过 30 条

    /**
     * 构建推荐区块（网格布局）：推荐页的「本地热播」「全球热播」使用
     * @param {boolean} defaultExpand 初访（无保存的折叠状态）时是否默认展开本栏目；
     *        由 _enableAccordion 识别，本栏目无数据未渲染时自动回退到首个栏目
     */
    /** 新闻类语言过滤（渲染层）：只过滤「新闻/语言类」电台，音乐台保留 */
    function _lpFilterStations(arr) {
        try {
            if (window.LanguagePrefs && typeof window.LanguagePrefs.filterListStrict === 'function') {
                return window.LanguagePrefs.filterListStrict(arr || []);
            }
        } catch (e) {}
        return arr || [];
    }

    function _buildRecommendSection(icon, title, stationsList, secKey, defaultExpand, sub) {
        stationsList = _lpFilterStations(stationsList);
        if (!stationsList || stationsList.length === 0) return '';
        _sectionStationsMap[secKey] = stationsList; // 登记栏目完整数组，供播放时写入队列
        var _t = window.t || function(k) { return k; };
        var html = '<div class="recommend-section collapsible" data-section-key="' + secKey + '"'
            + (defaultExpand ? ' data-default-expand="1"' : '') + '>';
        html += '<div class="recommend-header"><span class="recommend-icon">' + icon + '</span><span class="serif-group-title">' + title
            + (sub ? '<span class="serif-group-title-sub">' + sub + '</span>' : '') + '</span></div>';
        html += '<div class="recommend-grid">';
        stationsList.forEach(function(station) {
            html += _buildRecommendCard(station);
        });
        html += '</div></div>';
        return html;
    }

    /**
     * 构建推荐卡片（网格形式）：推荐页的猜你喜欢/本地热播/全球热播使用
     */
    function _buildRecommendCard(station) {
        // 硬闸门：无 URL（播放不了）或无名（只能显示占位「电台」）的条目一律不生成卡片，
        // 避免匿名场景历史反查残留被渲染成幽灵卡片
        if (!station || !(resolveStreamUrl(station))) return '';
        if (!(station.name || station.station_name)) return '';
        var name = _escapeHtml(station.display_name || station.name || station.station_name || '电台');
        var flag = countryToFlag(station.countrycode || '');
        var delayMs = station.delay_ms || 0;
        var delayCls = delayClass(delayMs);
        var url = resolveStreamUrl(station) || '';
        var isFav = isFavorite({url: station.url, url_resolved: station.url_resolved});
        var isPlaying = _isStationPlaying(station);
        var cls = 'recommend-card' + (isFav ? ' favorited' : '') + (isPlaying ? ' playing' : '');
        var sid = station.id || station.station_uuid || station.station_id || '';
        var qtag = (window.qualityTagHtml ? window.qualityTagHtml(station) : '');
        var _delayTitle = (window.t ? window.t('delay') : '延迟') + ': ' + (delayMs > 0 ? delayMs + 'ms' : '--');
        return '<button type="button" class="' + cls + '" data-url="' + url + '" data-station-id="' + sid
            + '" data-station="' + _stationDataAttr(station) + '" data-favicon="' + (station.favicon || '') + '" data-delay-ms="' + delayMs + '" data-countrycode="' + (station.countrycode || '') + '">'
            + window._faviconImgTag(station.favicon, 'recommend-card-icon', '', '', station)
            + '<span class="recommend-card-label">'
            + '<span class="recommend-card-name" title="' + name + '">' + name + '</span>'
            + '<span class="recommend-card-meta">'
            + '<span class="recommend-card-dot ' + delayCls + '" title="' + _delayTitle + '">' + (isFav ? '★' : '●') + '</span>'
            + (qtag || '')
            + '</span>'
            + '</span>'
            + '<span class="card-ring" aria-hidden="true"></span>'
            + '</button>';
    }

    // ============ 推荐页「列表型」栏目（场景歌单 / 附近电台）============
    // 展示口径与「本地热播」一致：同一套卡片网格（.recommend-grid + .recommend-card + 点击播放）。
    // 区别只在条数：首屏只铺 RECOMMEND_LIST_FIRST 条，余量由「显示更多」按钮每次再放
    // RECOMMEND_LIST_STEP 条（此前这 3 栏是跑马灯，横向一次渲染 3N 张卡且没有加载入口）。
    var RECOMMEND_LIST_FIRST = 12;  // 列表型栏目首屏条数
    var RECOMMEND_LIST_STEP = 12;   // 列表型栏目每次「显示更多」追加条数
    var _listSections = {};         // secKey -> { stations, limit, shown, more, forceMore }

    /**
     * 生成「列表型」栏目骨架：header + 空卡片网格 + 隐藏的「显示更多」按钮
     * opts: icon / title / sectionKey / desc / sectionId /
     * sectionStyle / sectionClass / sectionAttr / defaultExpand /
     * placeholder（网格内先放的占位文案，如「加载中」，数据到货后被 _setListSection 覆盖）
     */
    function _buildListSectionHTML(opts) {
        var _t = window.t || function(k) { return k; };
        var cls = 'recommend-section collapsible' + (opts.sectionClass ? ' ' + opts.sectionClass : '');
        var html = '<div class="' + cls + '"'
            + (opts.sectionId ? ' id="' + opts.sectionId + '"' : '')
            + ' data-section-key="' + opts.sectionKey + '"'
            + (opts.defaultExpand ? ' data-default-expand="1"' : '')
            + (opts.sectionAttr || '')
            + (opts.sectionStyle ? ' style="' + opts.sectionStyle + '"' : '')
            + '>';
        html += '<div class="recommend-header">';
        html += '<span class="recommend-icon">' + opts.icon + '</span>';
        html += '<div class="recommend-header-content">';
        html += '<span class="serif-group-title">' + opts.title;
        if (opts.sub) {
            html += '<span class="serif-group-title-sub">' + opts.sub + '</span>';
        }
        html += '</span>';
        if (opts.desc) {
            html += '<div class="recommend-header-text">';
            html += '<div class="playlist-hero-desc">' + opts.desc + '</div>';
            html += '</div>';
        }
        html += '</div>';
        if (opts.headerActionHtml) html += opts.headerActionHtml;
        html += '</div>';
        html += '<div class="recommend-grid" data-list-grid="' + opts.sectionKey + '">'
            + (opts.placeholder ? '<div class="recommend-loading">' + _skeletonGrid(8) + '</div>' : '')
            + '</div>';
        html += '<button type="button" class="paged-load-more" data-list-more="' + opts.sectionKey + '" style="display:none;" onclick="_listSectionMore(this)">'
            + (_t('showMore') || '显示更多') + '</button>';
        html += '</div>';
        return html;
    }

    /**
     * 登记栏目数据并渲染首屏
     * @param {number} [limit] 本栏目最终最多展示的条数（附近电台=min(数据量,90)；省略时=本地数据量）。注意必须由调用方按「数据是否已全部到齐」算好上限。
     * @param {object} [opts] revealAll: 直接铺满已登记数据（「显示更多」拉回新数据时用）；
     *                        more: 本地数据铺满后继续拉取的回调；
     *                        forceMore: 强制显示按钮（拉取失败时留重试入口）
     */
    function _setListSection(key, stations, limit, opts) {
        opts = opts || {};
        var list = _lpFilterStations((stations || []).slice());
        var max = (typeof limit === 'number' && limit > 0) ? limit : list.length;
        // 推荐页会因切栏目/异步数据到达反复重渲染：重渲染时保留用户已展开的条数，
        // 否则「显示更多」点出来的内容会自己缩回 12 个（首次进入无历史状态，仍是 12 个）
        var prev = _listSections[key];
        var shown = opts.revealAll
            ? Math.min(max, list.length)
            : Math.min(max, list.length, Math.max(RECOMMEND_LIST_FIRST, prev ? prev.shown : 0));
        _listSections[key] = {
            stations: list,
            limit: max,
            shown: shown,
            more: opts.more || null,
            forceMore: !!opts.forceMore
        };
        _paintListSection(key);
    }

    /** 按当前 shown 重绘栏目网格，并同步「显示更多」按钮与播放队列 */
    function _paintListSection(key) {
        var d = _listSections[key];
        var sec = _recommendSectionEl(key);
        if (!d || !sec) return;
        var grid = sec.querySelector('[data-list-grid]');
        if (!grid) return;
        var shown = d.stations.slice(0, d.shown);
        grid.innerHTML = shown.map(function(st) { return _buildRecommendCard(st); }).join('');
        _bindCategoryItemEvents(grid);
        // 播放队列 = 当前已展示的电台（与跑马灯时期口径一致：耳机/蓝牙 next/prev 只在本栏露出的台内环绕）
        _sectionStationsMap[key] = shown;
        var btn = sec.querySelector('[data-list-more]');
        if (!btn) return;
        btn.style.display = (d.forceMore || d.shown < d.limit) ? '' : 'none';
    }

    /**
     * 附近电台数据到货后**就地补齐这一栏**（只重绘本栏网格）。
     * 相比整页 _renderRecommendPage：不会重置用户已展开的条数、滚动位置，也不闪其它栏目。
     * 栏目不在 DOM 里（首次渲染时还没定位 / 用户不在推荐页）时退回整页重渲染。
     * @param {Array} stations 线上查询结果（window.NEARBY_STATIONS）
     * @returns {boolean} 是否已消费这份数据（false = 栏目不在页面上，等下次渲染时自然带上）
     */
    window._refreshNearbySection = function(stations) {
        var list = (stations || []).slice();
        var sec = _recommendSectionEl('recommend-nearby-station');
        if (list.length && sec && sec.querySelector('[data-list-grid]')) {
            var _t = window.t || function(k) { return k; };
            // 州省名可能刚到：主标题保持「附近电台」，地名更新到副标题（副标题不存在则建、为空则移除）
            var gTitle = sec.querySelector('.recommend-header .serif-group-title');
            if (gTitle) {
                var subEl = gTitle.querySelector('.serif-group-title-sub');
                var newSub = _nearbySectionSub(_t);
                if (gTitle.firstChild && gTitle.firstChild.nodeType === 3) {
                    gTitle.firstChild.nodeValue = _nearbySectionTitle(_t);
                }
                if (newSub) {
                    if (!subEl) {
                        subEl = document.createElement('span');
                        subEl.className = 'serif-group-title-sub';
                        gTitle.appendChild(subEl);
                    }
                    subEl.textContent = newSub;
                } else if (subEl) {
                    subEl.parentNode.removeChild(subEl);
                }
            }
            _setListSection('recommend-nearby-station', list, Math.min(list.length, NEARBY_MAX));
            return true;
        }
        if (_rwCurrentCategory() === 'recommend') {
            var c = document.getElementById('pageHome');
            if (c) { _renderRecommendPage(c); return true; }
        }
        return false;
    };

    /** 「显示更多」：先放本地已登记的余量，放完了再交给栏目的 more 回调 */
    function _showMoreListSection(key) {
        var d = _listSections[key];
        if (!d) return;
        if (d.shown < Math.min(d.stations.length, d.limit)) {
            d.shown = Math.min(d.shown + RECOMMEND_LIST_STEP, d.stations.length, d.limit);
            _paintListSection(key);
            return;
        }
        if (typeof d.more === 'function') d.more();
    }

    /** 「显示更多」按钮入口（全局，供骨架内联 onclick 调用） */
    window._listSectionMore = function(btn) {
        if (!btn) return;
        var sec = btn.closest ? btn.closest('.recommend-section[data-section-key]') : null;
        if (!sec) return;
        _showMoreListSection(sec.getAttribute('data-section-key'));
    };

    /**
     * 统一取数（2026-11-08，供纯收听切台序列等外部消费）：给定推荐栏目 key 返回该栏目电台数组。
     * 优先级：列表型栏目全量(_listSections) → 播放队列登记(_sectionStationsMap，网格栏目存全量)
     * → 已渲染卡片 data-station 解析（与推荐页所见一致）→ 特定栏目已知数据源兜底。
     */
    window._recommendSectionList = function(secKey) {
        if (!secKey) return [];
        try {
            var ls = _listSections[secKey];
            if (ls && Array.isArray(ls.stations) && ls.stations.length) return ls.stations.slice();
            var sm = _sectionStationsMap[secKey];
            if (Array.isArray(sm) && sm.length) return sm.slice();
            var sec = document.querySelector('.recommend-section[data-section-key="' + secKey + '"]');
            if (sec) {
                var out = [];
                var cards = sec.querySelectorAll('.recommend-card[data-station]');
                for (var i = 0; i < cards.length; i++) {
                    var raw = cards[i].getAttribute('data-station');
                    if (!raw) continue;
                    try {
                        var st = JSON.parse(raw);
                        if (st && (st.url || st.url_resolved)) out.push(st);
                    } catch (ee) {}
                }
                if (out.length) return out;
            }
            if (secKey === 'recommend-favorites') return _favOrderedList();
            // 电台工坊：三栏兜底全部从本地数据即时生成，绝不借云端缓存
            if (secKey === 'recommend-personal') return _rwGuessStations();
            if (secKey === 'recommend-playlist') return _rwSceneStations(_rwCurrentSceneKey());
            if (secKey === 'recommend-nearby-station') return _rwNearbyStations();
        } catch (e) {}
        return [];
    };

    /**
     * 1422：极简页栏目全量读取入口——保证「主页该栏目展示的全套电台」可用于切台序列。
     * 口径（用户插入 2026-11-09）：全量 = 主页显示出来的电台数量（热播=前 12 等），不是后台全量榜。
     * 已登记的栏目 _recommendSectionList 直接返回全量，此处只处理未登记/未到货：
     * 收藏/歌单同步补登记；热播/猜你喜欢/附近按 10s 节流触发加载（极简页 2s 滴答会持续调用）。
     */
    var _ensureSecThrottle = {};
    window._ensureRecommendSectionList = function(secKey) {
        if (!secKey) return;
        try {
            if (_recommendSectionList(secKey).length) return; // 全量已齐，无动作
            if (secKey === 'recommend-favorites') {
                var fl = _favOrderedList();
                if (fl.length) _setListSection('recommend-favorites', fl, fl.length);
                return;
            }
            if (secKey === 'recommend-personal') {
                var gl = _rwGuessStations();
                if (gl.length) _setListSection('recommend-personal', gl, gl.length);
                return;
            }
            if (secKey === 'recommend-playlist') {
                var plList = _rwSceneStations(_rwCurrentSceneKey());
                if (plList.length) _setListSection('recommend-playlist', plList, plList.length);
                return;
            }
            if (secKey === 'recommend-nearby-station') {
                var nl = _rwNearbyStations();
                if (nl.length) _setListSection('recommend-nearby-station', nl, nl.length);
                return;
            }
            var now = Date.now();
            if (now - (_ensureSecThrottle[secKey] || 0) < 10000) return; // 节流：2s 滴答不重复触发重渲染
            _ensureSecThrottle[secKey] = now;
            if (secKey === 'recommend-local-hot' || secKey === 'recommend-global-hot' || secKey === 'recommend-nearby-station') {
                // 热播=重算榜单并登记（含未渲染时）；附近=渲染占位，线上数据由 geo 流程到货后自动就地补齐
                var c = document.getElementById('pageHome');
                if (c && _renderRecommendPage) _renderRecommendPage(c);
            }
        } catch (e) {}
    };


    /** 是否正在播放该电台
     *  判定源与 markStationConnected 同源：优先用播放核心记录的当前电台
     *  （推荐页电台多数不在 stations(240) 内，只比对 stations[currentStationIndex] 会永远判 false） */
    function _isStationPlaying(station) {
        var url = resolveStreamUrl(station) || '';
        if (!url) return false;
        var cur = _currentPlayingStation
            || (window.__BR && window.__BR._currentPlayingStation)
            || (window.currentStationIndex >= 0 && window.stations ? window.stations[window.currentStationIndex] : null);
        if (!cur) return false;
        return cur.url_resolved === url || cur.url === url;
    }

    /** 取栏目容器 */
    function _recommendSectionEl(key) {
        return document.querySelector('.recommend-section[data-section-key="' + key + '"]');
    }

    /**
     * 渲染收藏页（按新闻/音乐分组）
     */
    function _favEmptyHtml(_t) {
        return '<div class="category-empty category-empty-rich">'
            + '<div class="fav-empty-mark" aria-hidden="true">★</div>'
            + '<div class="fav-empty-title">' + _t('noFavStation', '暂无收藏电台') + '</div>'
            + '<div class="fav-empty-sub">' + _t('favEmptyHint', '长按任意电台卡片即可收藏') + '</div>'
            + '<button type="button" class="fav-empty-cta" onclick="switchPage(\'explore\')">' + _t('goExplore', '去探索') + '</button>'
            + '</div>';
    }
    function _renderFavoritesPage(container) {
        var _t = window.t || function(k) { return k; };
        // 先用 stations 全量数据补全老收藏/云端同步收藏缺失的 favicon、delay_ms、countrycode 等字段，
        // 否则收藏卡会显示默认图标、延迟未知（灰色星），与 displayFavoritesList 的补全行为保持一致
        if (typeof window.enrichFavorites === 'function') {
            try { window.enrichFavorites(); } catch (e) { console.warn('[renderFavoritesPage] enrichFavorites 失败:', e); }
        }
        // 旧版收藏自愈：本地补不上字段的收藏按 uuid 向后端取整行回填（缺国家图标等）
        if (typeof window.backfillFavoritesFromApi === 'function') {
            try { window.backfillFavoritesFromApi(); } catch (e) { console.warn('[renderFavoritesPage] backfillFavoritesFromApi 失败:', e); }
        }
        if (!Array.isArray(favorites) || favorites.length === 0) {
            // 收藏为空但存在分组时仍要渲染分组区：跨设备同步下「新设备刚拉回分组、
            // 收藏还没到位」是正常中间态；把分组藏起来会让用户以为数据丢了。
            var _gs = (window.FavGroups && window.FavGroups.getGroups) ? window.FavGroups.getGroups() : [];
            var _groupsHtml = (_gs.length && window.FavGroups && window.FavGroups.renderSectionHTML)
                ? window.FavGroups.renderSectionHTML() : '';
            container.innerHTML = '<div class="category-content">' + _groupsHtml +
                _favEmptyHtml(_t) + '</div>';
            if (_groupsHtml) {
                _bindFavoritesItemEvents(container);
                if (window.FavGroups && window.FavGroups.bind) window.FavGroups.bind(container);
            }
            return;
        }
        // 「全部电台」本身也是手风琴的一项（与自定义分组共用 .fav-group 结构与 toggle 委托），
        // 展开态由 station-groups.js 的 expandedId 统一管理，默认展开。
        // 必须先于分组区块算出来：展开态由 station-groups.js 的 expandedId 统一管理，默认展开。
        var allId = (window.FavGroups && window.FavGroups.ALL_ID) || '__all__';
        var allOpen = (window.FavGroups && window.FavGroups.isOpen) ? window.FavGroups.isOpen(allId) : true;
        // 直接以 favorites 原数组下标遍历（idx 即为 favorites 数组下标），使卡片 id 与
        // station-renderer 的 updateStationHighlight、cache-system 的 fromFavorites 索引保持一致。
        var _favRendered = 0;
        var _orderList = (window.FavGroups && window.FavGroups.allDisplayStations) ? window.FavGroups.allDisplayStations() : favorites.slice();
        var _inSortMode = window.FavGroups && window.FavGroups.isSortMode && window.FavGroups.isSortMode();
        var _idxByStation = {};
        favorites.forEach(function (st, i) { if (st) _idxByStation[st] = i; });
        var _cardParts = [];
        _orderList.forEach(function (station) {
            if (!station) return;
            if (allOpen) {
                _favRendered++;
                var idx = _idxByStation[station] != null ? _idxByStation[station] : 0;
                var cardHtml = _buildStationCard(station, idx, 'fav');
                if (_inSortMode) {
                    var key = (window.FavGroups && window.FavGroups.canonKey) ? window.FavGroups.canonKey(station) : '';
                    cardHtml = '<div class="fg-sort-cell" data-key="' + key + '"><span class="fg-drag-handle" title="点击并拖动排序「全部电台」">≡</span><div class="fg-sort-cardwrap">' + cardHtml + '</div></div>';
                }
                _cardParts.push(cardHtml);
            }
        });
        var gridHtml;
        if (_favRendered === 0) {
            gridHtml = _favEmptyHtml(_t);
        } else if (allOpen) {
            gridHtml = '<div class="category-grid" id="favGrid">' + _cardParts.join('') + '</div>';
        } else {
            gridHtml = '';
        }
        // 「全部电台」折叠头：data-group-id 只挂在头部、外层不带，这样拖拽悬停到
        // 「全部电台」区域不会被识别为可投放目标（卡片本来就在其中，投进去无意义）
        var allBody = gridHtml;
        var allTitle = '<div class="fav-group fav-group-all' + (allOpen ? ' open' : '') + '" data-group-id="' + allId + '">'
            + '<div class="fav-group-header" data-action="toggle" data-group-id="' + allId + '">'
            + '<span class="fav-group-caret">' + (allOpen ? '▾' : '▸') + '</span>'
            + '<span class="fav-group-name">' + _t('fgAllStations') + '</span>'
            + '<span class="fav-group-actions" style="display:none"></span>'
            + '<span class="fav-group-count">' + _favRendered + '</span>'
            + '</div>'
            + '<div class="fav-group-body"' + (allOpen ? '' : ' style="display:none"') + '>' + allBody + '</div>'
            + '</div>';
        // 「我的分组」手风琴区块（新建/重命名/解散/拖拽入组），见 station-groups.js。
        // 分组在上、「全部电台」在下：拖拽源在下方，目标分组始终在顶部可见，便于入组。
        var groupsHtml = (window.FavGroups && window.FavGroups.renderSectionHTML) ? window.FavGroups.renderSectionHTML() : '';
        container.innerHTML = '<div class="category-content">' + groupsHtml + allTitle + _buildConnectivityHTML() + '</div>';
        _bindFavoritesItemEvents(container);
        if (window.FavGroups && window.FavGroups.bind) window.FavGroups.bind(container);
    }

    /**
     * 构建分组区块（网格布局）
     */
    function _buildGroupSection(title, icon, stationsList, groupKey) {
        if (!stationsList || stationsList.length === 0) return '';
        _sectionStationsMap[groupKey] = stationsList; // 登记栏目完整数组，供播放时写入队列
        var html = '<div class="recommend-section collapsible" data-section-key="' + groupKey + '">';
        html += '<div class="recommend-header"><span class="recommend-icon">' + icon + '</span><span class="recommend-title">' + title + '</span>';
        html += '<span class="category-row-count">' + stationsList.length + ((window.t||function(k){return k;})('stationUnit')||'台') + '</span></div>';
        html += '<div class="category-grid">';
        stationsList.forEach(function(station, idx) {
            html += _buildStationCard(station, idx, groupKey);
        });
        html += '</div></div>';
        return html;
    }


    /**
     * 收藏页点击电台 → 决定耳机/通知栏的换台范围（「播放列表」）。
     *   分组内的卡片 → 该分组的电台；「全部电台」或不在任何分组容器内 → 整份收藏。
     * 复用 _applyColumnFromEl 的收藏分组分支（同一套判定，避免两处逻辑漂移）；
     * 分组判定未命中（DOM 结构变动等）时兜底整份收藏，保证列表一定被设置。
     * @param {Element} el 被点击的卡片
     * @returns {Array|null} 已写入的播放列表
     */
    function _applyFavoritesPlaylist(el) {
        var list = _applyColumnFromEl(el);
        if (!list || !list.length) {
            list = (typeof window.buildFavoritesDisplayList === 'function') ? window.buildFavoritesDisplayList() : null;
            if (list && list.length) {
                BRState.setDisplayList(list);
            }
        }
        return list;
    }
    window._applyFavoritesPlaylist = _applyFavoritesPlaylist;

    /**
     * 绑定收藏页点击事件：播放并移到首位
     */
    function _bindFavoritesItemEvents(container) {
        container.querySelectorAll('.station-card').forEach(function(btn) {
            btn.addEventListener('click', function() {
                // 通过 data-url 在 favorites 中查找
                var url = btn.getAttribute('data-url');
                // 点击收藏页电台 = 明确选择该栏目，换台范围取「卡片所在的分组」（分组内卡片）
                // 或整份收藏（「全部电台」）。见 _applyFavoritesPlaylist。
                // 必须放在早退判断之前：url 缺失或 favIdx 未命中时也要保证列表已设置，
                // 否则耳机/蓝牙换台会停在旧栏目列表。
                _applyFavoritesPlaylist(btn);
                if (!url) {
                    // 云同步收藏可能只有 id 无 url：从卡片内嵌 JSON 还原对象后按 uuid 解析播放地址。
                    // （原实现在此误传尚未赋值的 station 变量 → 该分支恒为 undefined，点了没反应。）
                    var _noUrlFav = null;
                    try {
                        var _rawSt = btn.getAttribute('data-station');
                        if (_rawSt) _noUrlFav = JSON.parse(_rawSt);
                    } catch (e) { _noUrlFav = null; }
                    if (!_noUrlFav || (!_noUrlFav.url && !_noUrlFav.url_resolved)) {
                        if (window.showStatusMsg) window.showStatusMsg('该收藏缺少播放地址，请下拉刷新后重试');
                        return;
                    }
                    // 优先换用 favorites 中的同一对象：解析出的地址才能写回收藏并同步到分组列表
                    var _nu = _noUrlFav.station_uuid || _noUrlFav.stationuuid || _noUrlFav.id || '';
                    if (_nu) {
                        for (var _ni = 0; _ni < favorites.length; _ni++) {
                            var _nf = favorites[_ni];
                            if (_nf && (_nf.station_uuid === _nu || _nf.stationuuid === _nu || _nf.id === _nu)) {
                                _noUrlFav = _nf;
                                break;
                            }
                        }
                    }
                    if (typeof window._playFavoriteById === 'function') window._playFavoriteById(_noUrlFav, btn);
                    return;
                }
                var favIdx = -1;
                for (var i = 0; i < favorites.length; i++) {
                    var s = favorites[i];
                    if (s && (s.url_resolved === url || s.url === url)) { favIdx = i; break; }
                }
                if (favIdx < 0 || favIdx >= favorites.length) return;

                var station = favorites[favIdx];

                // 同时把收藏移到第一位（与旧版 playFavorite 相同逻辑）
                if (favIdx > 0) {
                    favorites.splice(favIdx, 1);
                    favorites.unshift(station);
                    if (typeof window.saveFavorites === 'function') window.saveFavorites();
                }

                // 重排后刷新一次播放列表：让“正在播放的台”排在第 0 位（分组内点击则在该分组内第 0 位），
                // 使播放列表顺序与收藏页视觉顺序一致、cur=0，耳机 next/prev 直观环绕。
                _applyFavoritesPlaylist(btn);

                // 在 stations 中查找索引
                var url = resolveStreamUrl(station) || '';
                var stationIdx = -1;
                for (var i = 0; i < (window.stations || []).length; i++) {
                    var s = window.stations[i];
                    if (s && (s.url_resolved === url || s.url === url)) {
                        stationIdx = i;
                        break;
                    }
                }

                // 播放列表已在点击处理开头按「卡片所在分组」统一设置（见上方 _applyFavoritesPlaylist）

                if (stationIdx >= 0 && typeof window.playStation === 'function') {
                    if (typeof window._mergeStationFields === 'function') {
                        window._mergeStationFields(stations[stationIdx], station);
                    }
                    window.playStation(stationIdx);
                } else if (typeof window.playStationByUrl === 'function') {
                    var sid = station.id || station.station_uuid || station.station_id || '';
                    window.playStationByUrl(url, station.name, station.favicon, sid, station);
                }

                // 重绘收藏页（电台已移到首位）
                if (typeof window._renderFavoritesPage === 'function') {
                    var pageHome = document.getElementById('pageHome');
                    if (pageHome) window._renderFavoritesPage(pageHome);
                }
            });
        });
    }

    /**
     * 渲染新闻页（按国家/地域分组；本地新闻按 state 分组）
     */
    function _renderNewsPage(container) {
        function _score(s) { return (s.clickcount || 0) * 1.0 - (s.delay_ms || 0) * 0.003; }

        var all = (window.stations || [])
            .filter(function(s) {
                var tags = (s.tags || '').toLowerCase();
                var isNews = /news|talk|information|current/i.test(tags) && !/crosstalk|comed(?:y|ian)/i.test(tags);
                if (!isNews) return false;
                // 语言过滤：非"全部"时按当前语言筛选（数据未按语言过滤时才需要）
                if (currentLanguage && currentLanguage !== 'all' && currentLanguage !== 'recommend' && currentLanguage !== 'favorites' && !window._dataIsLangFiltered) {
                    return (s.language || '').toLowerCase().indexOf(currentLanguage.toLowerCase()) !== -1;
                }
                return true;
            })
            .sort(function(a, b) { return _score(b) - _score(a); });
        all = _lpFilterStations(all);   // 新闻类语言偏好过滤

        if (all.length === 0) {
            container.innerHTML = '<div class="category-empty">' + (window.t('noNewsStation') || '暂无新闻电台') + '</div>' + _buildConnectivityHTML();
            return;
        }

        // 按国家分组
        var grouped = {};
        all.forEach(function(st) {
            var code = st.countrycode || '__unknown';
            if (!grouped[code]) grouped[code] = { key: code, country: st.country || '', stations: [] };
            grouped[code].stations.push(st);
        });

        var html = '<div class="category-content">';
        var groups = Object.values(grouped).sort(function(a, b) { return b.stations.length - a.stations.length; });
        var _t = window.t || function(k) { return k; };

        // 国家代码 → 中文正式名称
        var _countryNames = {
            'CN': '中国', 'US': '美国', 'GB': '英国', 'JP': '日本', 'KR': '韩国',
            'FR': '法国', 'DE': '德国', 'IT': '意大利', 'ES': '西班牙', 'PT': '葡萄牙',
            'RU': '俄罗斯', 'CA': '加拿大', 'AU': '澳大利亚', 'NZ': '新西兰',
            'BR': '巴西', 'AR': '阿根廷', 'MX': '墨西哥', 'IN': '印度',
            'ID': '印度尼西亚', 'MY': '马来西亚', 'SG': '新加坡', 'PH': '菲律宾',
            'TH': '泰国', 'VN': '越南', 'TW': '中国台湾', 'HK': '中国香港', 'MO': '中国澳门',
            'NL': '荷兰', 'BE': '比利时', 'CH': '瑞士', 'AT': '奥地利', 'SE': '瑞典',
            'NO': '挪威', 'DK': '丹麦', 'FI': '芬兰', 'PL': '波兰',
            'TR': '土耳其', 'IL': '以色列', 'SA': '沙特阿拉伯', 'AE': '阿联酋',
            'EG': '埃及', 'ZA': '南非', 'IE': '爱尔兰', 'GR': '希腊',
            'UA': '乌克兰', 'RO': '罗马尼亚', 'CZ': '捷克', 'HU': '匈牙利',
            'CL': '智利', 'CO': '哥伦比亚', 'PE': '秘鲁', 'CU': '古巴',
            'IR': '伊朗', 'IQ': '伊拉克', 'PK': '巴基斯坦', 'BD': '孟加拉国',
            'KE': '肯尼亚', 'NG': '尼日利亚', 'MA': '摩洛哥', 'DZ': '阿尔及利亚',
            '__unknown': '未知地区',
        };
        function _cn(code, fallback) { return _countryNames[code] || fallback || code; }
        var _isZh = currentLanguage === 'chinese' || currentLanguage === 'zh' || (typeof window.getLanguage === 'function' && window.getLanguage() === 'zh');

        groups.forEach(function(g) {
            var title = _isZh ? _cn(g.key, g.country) : (g.country || g.key);
            var secKey = 'news-' + g.key.replace(/\|/g, '-');
            html += '<div class="recommend-section collapsible" data-section-key="' + secKey + '" data-total="' + g.stations.length + '">'
                + '<div class="recommend-header paged-group-header" onclick="_togglePagedGroup(this)">'
                + '<span class="recommend-header-toggle">▸</span>'
                + '<span class="recommend-header-icon">🌍</span>'
                + '<span class="recommend-header-name">' + title + '</span>'
                + '<span class="recommend-header-count">' + g.stations.length + ' ' + _t('stationUnit') + '</span>'
                + '</div>'
                + '<div class="recommend-body" style="display:none">'
                + '<div class="category-grid" data-section="' + secKey + '"></div>'
                + '</div></div>';
        });
        html += _buildConnectivityHTML() + '</div>';
        container.innerHTML = html;
        _bindCategoryItemEvents(container);

        // 保存分页数据
        _pagedData = {};
        groups.forEach(function(g) {
            var k = 'news-' + g.key.replace(/\|/g, '-');
            _pagedData[k] = { stations: g.stations, offset: 0, pageSize: 24 };
        });
    }

    /**
     * 渲染音乐页（按流派分组，每组24台分页加载）
     */
    function _renderMusicPage(container) {
        function _score(s) { return (s.clickcount || 0) * 1.0 - (s.delay_ms || 0) * 0.003; }

        var _t = window.t || function(k) { return k; };
        var genres = [
            { key: 'pop', name: _t('genrePop'), icon: '🎤', pattern: /pop|top.?40|hit|contemporary/i },
            { key: 'rock', name: _t('genreRock'), icon: '🎸', pattern: /rock|metal|punk|alternative|indie/i },
            { key: 'jazz', name: _t('genreJazz'), icon: '🎷', pattern: /jazz|swing|blues|soul/i },
            { key: 'classical', name: _t('genreClassical'), icon: '🎻', pattern: /classical|classic|symphony|orchestra|opera/i },
            { key: 'electronic', name: _t('genreElectronic'), icon: '🎧', pattern: /electronic|edm|dance|house|techno|trance/i },
            { key: 'ambient', name: _t('genreAmbient'), icon: '🌙', pattern: /ambient|chill|relax|lounge|meditation/i },
            { key: 'country', name: _t('genreCountry'), icon: '🤠', pattern: /country|folk|americana/i },
            { key: 'latin', name: _t('genreLatin'), icon: '💃', pattern: /latin|salsa|bachata|reggaeton|cumbia/i },
            { key: 'hiphop', name: _t('genreHiphop'), icon: '🎤', pattern: /hip.?hop|rap|trap|rnb|r&b/i },
            { key: 'othermusic', name: _t('genreOtherMusic'), icon: '🎶', pattern: /reggae|funk|gospel|disco|world|new.?age|bluegrass|christian|soundtrack|instrumental|music|folk|singer|songwriter|variety/i }
        ];

        var html = '<div class="category-content">';
        _pagedData = {};

        var genreResults = [];
        genres.forEach(function(genre) {
            var stations = (window.stations || [])
                .filter(function(s) {
                    var tags = (s.tags || '').toLowerCase();
                    var matchesGenre = genre.pattern.test(tags);
                    if (!matchesGenre) return false;
                    // 语言过滤：非"全部"时按当前语言筛选（数据未按语言过滤时才需要）
                    if (currentLanguage && currentLanguage !== 'all' && currentLanguage !== 'recommend' && currentLanguage !== 'favorites' && !window._dataIsLangFiltered) {
                        return (s.language || '').toLowerCase().indexOf(currentLanguage.toLowerCase()) !== -1;
                    }
                    return true;
                })
                .sort(function(a, b) { return _score(b) - _score(a); });
            if (stations.length > 0) {
                genreResults.push({ genre: genre, stations: stations, count: stations.length });
            }
        });
        // 按组内电台数从多到少排序
        genreResults.sort(function(a, b) { return b.count - a.count; });

        genreResults.forEach(function(result) {
            var genre = result.genre;
            var stations = result.stations;
            var secKey = 'music-' + genre.key;
            html += '<div class=\"recommend-section collapsible\" data-section-key=\"' + secKey + '\" data-total=\"' + stations.length + '\">'
                + '<div class=\"recommend-header paged-group-header\" onclick=\"_togglePagedGroup(this)\">'
                + '<span class=\"recommend-header-toggle\">▸</span>'
                + '<span class=\"recommend-header-icon\">' + genre.icon + '</span>'
                + '<span class=\"recommend-header-name\">' + genre.name + '</span>'
                + '<span class=\"recommend-header-count\">' + stations.length + ' ' + _t('stationUnit') + '</span>'
                + '</div>'
                + '<div class=\"recommend-body\" style=\"display:none\">'
                + '<div class=\"category-grid\" data-section=\"' + secKey + '\"></div>'
                + '</div></div>';
            _pagedData[secKey] = { stations: stations, offset: 0, pageSize: 24 };
            _sectionStationsMap[secKey] = stations; // 登记栏目完整数组，供播放时写入队列
        });

        html += _buildConnectivityHTML() + '</div>';
        container.innerHTML = html || '<div class="category-empty">' + (window.t('noMusicStation') || '暂无音乐电台') + '</div>' + _buildConnectivityHTML();
        _bindCategoryItemEvents(container);
    }

    // 分页数据存储（组内 24 台分页）
    var _pagedData = {};

    /**
     * 展开/收起分组，展开时渲染前 24 台
     */
    window._togglePagedGroup = function(header) {
        var section = header.closest('.recommend-section');
        if (!section) return;
        var body = section.querySelector('.recommend-body');
        if (!body) return;
        var isOpen = body.style.display !== 'none';

        if (isOpen) {
            body.style.display = 'none';
            header.querySelector('.recommend-header-toggle').textContent = '▸';
            return;
        }

        // 手风琴：折叠其他所有展开的分组
        var parent = section.closest('.category-content');
        if (parent) {
            parent.querySelectorAll('.recommend-section .recommend-body').forEach(function(otherBody) {
                if (otherBody !== body && otherBody.style.display !== 'none') {
                    otherBody.style.display = 'none';
                    var otherHdr = otherBody.closest('.recommend-section').querySelector('.recommend-header-toggle');
                    if (otherHdr) otherHdr.textContent = '▸';
                }
            });
        }

        body.style.display = 'block';
        header.querySelector('.recommend-header-toggle').textContent = '▾';
        var grid = body.querySelector('.category-grid');
        if (!grid) return;
        var secKey = grid.getAttribute('data-section');
        var data = _pagedData[secKey];
        if (!data || data.offset > 0) return; // 已有内容不重复渲染
        _renderPagedChunk(grid, secKey);
    };


