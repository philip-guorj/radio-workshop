    function _renderPagedChunk(grid, secKey) {
        var data = _pagedData[secKey];
        if (!data) return;
        var start = data.offset;
        var end = Math.min(start + data.pageSize, data.stations.length);
        var chunk = data.stations.slice(start, end);
        if (chunk.length === 0) return;

        chunk.forEach(function(st) {
            var name = st.display_name || st.name || st.station_name || '电台';
            var escName = _escapeHtml(name);
            var fav = (typeof window.safeFaviconUrl === 'function') ? window.safeFaviconUrl(st.favicon) : (st.favicon || 'app-icon.png');
            var delayMs = st.delay_ms || 0;
            var delayCls = delayClass(delayMs);
            var flag = countryToFlag(st.countrycode || '');
            var sid = st.id || st.station_uuid || '';
            var url = resolveStreamUrl(st) || '';
            var isFav = isFavorite({url: st.url, url_resolved: st.url_resolved});
            grid.innerHTML += '<div class="category-card' + (isFav ? ' favorited' : '') + '" data-url="' + url + '" data-station-id="' + sid + '" data-station="' + _stationDataAttr(st) + '" data-favicon="' + (st.favicon || '') + '" data-delay-ms="' + delayMs + '" data-countrycode="' + (st.countrycode || '') + '" onclick="window.playStationByEl(this);event.stopPropagation();">'
                + window._faviconImgTag(st.favicon, 'category-card-icon', '', '', st)
                + _buildTimeSegmentBar(st)
                + '<div class="category-card-name" title="' + escName + '">' + escName + '</div>'
                + '<div class="category-card-meta">'
                + (flag ? '<span class="category-card-flag">' + flag + '</span>' : '')
                + '<span class="category-card-dot ' + delayCls + '" title="' + (window.t ? window.t('delay') : '延迟') + ': ' + (delayMs > 0 ? delayMs + 'ms' : '--') + '">' + (isFav ? '★' : '●') + '</span>'
                + (window.qualityTagHtml ? window.qualityTagHtml(st) : '')
                + '</div>'
                + '</div>';
        });
        _bindCategoryItemEvents(grid);

        data.offset = end;

        // 移除旧加载更多按钮
        var oldBtn = grid.parentNode.querySelector('.paged-load-more');
        if (oldBtn) oldBtn.remove();

        // 还有更多 → 加按钮
        if (end < data.stations.length) {
            var remaining = data.stations.length - end;
            var btn = document.createElement('button');
            var _canMore = !!(window.Entitlement && window.Entitlement.canLoadMore());
            var _moreBase = (window.brT
                ? window.brT('catLoadMoreCount', '加载更多 ({0} 台)').replace('{0}', remaining)
                : '加载更多 (' + remaining + ' 台)');
            btn.className = _canMore ? 'paged-load-more' : 'paged-load-more vip-locked';
            // 非会员：按钮直接展示 VIP 🔒 锁定标识
            btn.textContent = _canMore ? _moreBase : ('VIP 🔒 ' + _moreBase);
            btn.onclick = function() {
                // VIP 门控（fail-closed）：非会员不触发加载，改为开通引导
                if (!window.Entitlement || !window.Entitlement.canLoadMore()) {
                    if (window.Entitlement) window.Entitlement.showVipPrompt('查看更多电台');
                    return;
                }
                _renderPagedChunk(grid, secKey);
            };
            grid.parentNode.appendChild(btn);
        }
    }

    /**
     * 启用手风琴折叠：所有分组一次只展开一个，状态保存到 localStorage
     * @param {HTMLElement} container - 包含 .recommend-section 的容器
     * @param {string} storageKey - localStorage 键名
     */
    function _enableAccordion(container, storageKey, alwaysFold) {
        var uid = 0;
        function syncHeader(section) {
            var hdr = section.querySelector('.recommend-header');
            if (!hdr) return;
            var open = !section.classList.contains('collapsed');
            if (!hdr.id) hdr.id = 'recHdr' + (++uid);
            hdr.setAttribute('aria-expanded', open ? 'true' : 'false');
            // 标题含独立「编辑」按钮时不再叠 role=button，避免按钮里套按钮；仍保留键盘可达。
            if (!hdr.querySelector('.rec-sec-edit')) hdr.setAttribute('role', 'button');
            hdr.setAttribute('tabindex', '0');
            var bodies = [];
            for (var i = 0; i < section.children.length; i++) {
                if (section.children[i] !== hdr) bodies.push(section.children[i]);
            }
            var ids = [];
            for (var b = 0; b < bodies.length; b++) {
                var body = bodies[b];
                if (!body.id) body.id = 'recBody' + (++uid);
                ids.push(body.id);
                if (open) { body.removeAttribute('inert'); body.setAttribute('aria-hidden', 'false'); }
                else { body.setAttribute('inert', ''); body.setAttribute('aria-hidden', 'true'); }
            }
            if (ids.length) hdr.setAttribute('aria-controls', ids.join(' '));
        }
        function syncAll() {
            container.querySelectorAll('.recommend-section.collapsible').forEach(syncHeader);
        }
        // 统计页面电台总数
        var totalStations = 0;
        container.querySelectorAll('.category-grid').forEach(function(grid) {
            totalStations += grid.children.length;
        });

        // ≤ 40 台 → 全部展开，不启用折叠（推荐页 alwaysFold=true 跳过此判断）
        if (!alwaysFold && totalStations <= 40) {
            container.querySelectorAll('.recommend-section').forEach(function(s) {
                s.classList.remove('collapsed', 'collapsible');
            });
            return;
        }

        // > 40 台 → 手风琴折叠
        // 给所有分组加上 collapsible 类
        container.querySelectorAll('.recommend-section').forEach(function(s) {
            if (!s.classList.contains('collapsible')) {
                s.classList.add('collapsible');
            }
        });
        // 从 localStorage 恢复折叠状态
        var saved = (function() { try { return JSON.parse(localStorage.getItem(storageKey) || '[]'); } catch(e) { return []; } })();
        // 如果 saved 包含了所有分组键，视为首次加载（防止上次全折叠导致全部折叠）
        var allKeys = [];
        container.querySelectorAll('.recommend-section.collapsible').forEach(function(s) {
            var k = s.getAttribute('data-section-key') || '';
            if (k) allKeys.push(k);
        });
        if (saved.length >= allKeys.length) { saved = []; }

        // 初访默认展开项：优先标记 data-default-expand="1" 的分组，否则 DOM 中第一个可折叠分组
        var defaultExpandSection = container.querySelector('.recommend-section.collapsible[data-default-expand="1"]')
            || container.querySelector('.recommend-section.collapsible');
        container.querySelectorAll('.recommend-section.collapsible').forEach(function(s) {
            var key = s.getAttribute('data-section-key') || '';
            // 初访时仅默认项展开，有保存状态时按保存的来
            var isCollapsed = saved.indexOf(key) >= 0 || (saved.length === 0 && s !== defaultExpandSection);
            if (isCollapsed) s.classList.add('collapsed');
        });
        syncAll();
        // 点击标题：手风琴切换，并保存状态
        container.querySelectorAll('.recommend-section.collapsible .recommend-header').forEach(function(hdr) {
            hdr.addEventListener('click', function(e) {
                if (e.target && e.target.closest && e.target.closest('.rec-sec-edit, .rw-scene-picker, .rw-scene-chip, .rw-nearby-picker, .rw-nearby-select')) return;
                var section = hdr.parentNode;
                var willExpand = section.classList.contains('collapsed');
                // 先收拢所有
                container.querySelectorAll('.recommend-section.collapsible').forEach(function(s) {
                    s.classList.add('collapsed');
                });
                if (willExpand) {
                    section.classList.remove('collapsed');
                    // 展开某栏目(板块)时，把该栏目完整电台列表写入播放列表，供耳机/蓝牙 next/prev 换台遍历
                    var _sk = section.getAttribute('data-section-key') || '';
                    var _sl = (_sectionStationsMap[_sk] || null);
                    if (_sl && _sl.length) {
                        BRState.setDisplayList(_sl);
                    }
                }
                // 保存状态
                var collapsed = [];
                container.querySelectorAll('.recommend-section.collapsible').forEach(function(s) {
                    if (s.classList.contains('collapsed')) {
                        var key = s.getAttribute('data-section-key') || '';
                        if (key) collapsed.push(key);
                    }
                });
                try { localStorage.setItem(storageKey, JSON.stringify(collapsed)); } catch(e) {}
                syncAll();
            });
            hdr.addEventListener('keydown', function(e) {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                if (e.target && e.target.closest && e.target.closest('.rec-sec-edit, .rw-scene-picker, .rw-scene-chip, .rw-nearby-picker, .rw-nearby-select')) return;
                e.preventDefault();
                hdr.click();
            });
        });
    }

    // ============ 其他（非新闻非音乐） ============

    function _renderOthersPage(container) {
        var _t = function (k, fb) { try { if (typeof window.brT === 'function') return window.brT(k, fb); var s = window.t && window.t(k); if (s && s !== k) return s; } catch (e) {} return fb || k; };
        var cNames = _t('countryNames') || {};
        var sNames = _t('stateNames') || {};

        // 等待电台数据加载完成
        if (!window.stations || window.stations.length === 0) {
            container.innerHTML = '<div class="category-empty">' + (_t('loading') || '加载中...') + '</div>' + _buildConnectivityHTML();
            if (!container._retryOthers) {
                container._retryOthers = true;
                var self = container;
                setTimeout(function() { _renderOthersPage(self); }, 500);
            }
            return;
        }
        // 检查数据是否完整（内置 200 个备用电台无标签/语种，需等 API 数据）
        var hasUsefulData = window.stations.some(function(s) { return s.tags || s.language; });
        if (!hasUsefulData) {
            container.innerHTML = '<div class="category-empty">' + (_t('loading') || '加载中...') + '</div>' + _buildConnectivityHTML();
            if (!container._retryOthersFull) {
                container._retryOthersFull = true;
                var self = container;
                setTimeout(function() { _renderOthersPage(self); }, 2000);
            }
            return;
        }

        // 非新闻、非音乐电台（语言由 window.stations 数据层筛选，不再重复过滤）
        var others = (window.stations || [])
            .filter(function(s) {
                var tags = (s.tags || '').toLowerCase();
                var isNews = /news|talk|information|current/i.test(tags) && !/crosstalk|comed(?:y|ian)/i.test(tags);
                var isMusic = /pop|top.?40|hit|contemporary|rock|metal|punk|alternative|indie|jazz|swing|blues|soul|classical|classic|symphony|orchestra|opera|electronic|edm|dance|house|techno|trance|ambient|chill|relax|lounge|meditation|country|folk|americana|latin|salsa|bachata|reggaeton|cumbia|hip.?hop|rap|trap|rnb|r&b|music/i.test(tags);
                return !isNews && !isMusic;
            });

        if (others.length === 0) {
            container.innerHTML = '<div class="category-empty">' + (_t('noOthersStation') || '暂无其他电台') + '</div>' + _buildConnectivityHTML();
            return;
        }

        // 按国家+州分组（同新闻页）
        var grouped = {};
        others.forEach(function(station) {
            var state = station.state || '';
            var countrycode = station.countrycode || '';
            var country = station.country || '';
            var groupKey = state ? countrycode + '|' + state : countrycode + '|__';
            if (!grouped[groupKey]) {
                grouped[groupKey] = { key: groupKey, countrycode: countrycode, state: state, country: country, stations: [] };
            }
            grouped[groupKey].stations.push(station);
        });

        // 各组内按延迟低优先排序
        Object.keys(grouped).forEach(function(k) {
            grouped[k].stations.sort(function(a, b) {
                var da = (a.delay_ms > 0) ? a.delay_ms : Infinity;
                var db = (b.delay_ms > 0) ? b.delay_ms : Infinity;
                if (da !== db) return da - db;
                return (b.clickcount || 0) - (a.clickcount || 0);
            });
        });

        var html = '<div class="category-content">';
        // 统计各国电台总数
        var countryTotals = {};
        Object.values(grouped).forEach(function(g) {
            countryTotals[g.countrycode] = (countryTotals[g.countrycode] || 0) + g.stations.length;
        });

        var groups = Object.values(grouped).sort(function(a, b) {
            // 第一顺序：国家电台总数（降序）
            var totalA = countryTotals[a.countrycode] || 0;
            var totalB = countryTotals[b.countrycode] || 0;
            if (totalA !== totalB) return totalB - totalA;
            // 第二顺序：组内电台数（降序），国家级优先，其他排最后
            // 判断是否是"国家级"
            var aNational = a.state === 'National' || a.state === '';
            var bNational = b.state === 'National' || b.state === '';
            if (aNational !== bNational) return aNational ? -1 : 1;
            // "其他"排最后
            var aOther = a.state === 'Others' || (a.country || '').indexOf('其他') >= 0;
            var bOther = b.state === 'Others' || (b.country || '').indexOf('其他') >= 0;
            if (aOther !== bOther) return aOther ? 1 : -1;
            return b.stations.length - a.stations.length;
        });

        groups.forEach(function(g, idx) {
            var title = cNames[g.countrycode] || g.countrycode;
            if (g.state) {
                var _stateKey = g.state || '';
                var _stateTranslated = sNames[_stateKey] || sNames[_stateKey.toLowerCase()] || _stateKey;
                title += ' — ' + _stateTranslated;
            } else {
                title += ' — ' + (_t('favOther') || '其他');
            }
            var sectionKey = 'other-' + g.key.replace(/\|/g, '-');
            var s = _buildGroupSection(title, '📡', g.stations, sectionKey);
            html += s;
        });

        html += '</div>';
        container.innerHTML = html;
        _enableAccordion(container, 'brOthersCollapsed');
        _bindCategoryItemEvents(container);
    }

    // ============ 发现频道 ============

    function _renderDiscoveryPage(container) {
        var _t = function (k, fb) { try { if (typeof window.brT === 'function') return window.brT(k, fb); var s = window.t && window.t(k); if (s && s !== k) return s; } catch (e) {} return fb || k; };
        var html = '<div class="category-content">';

        // ---- 场景歌单（智能推荐） ----
        var playlistsData = window.PLAYLISTS_DATA;
        if (playlistsData && playlistsData.playlists && playlistsData.playlists.length) {
            var slotKey = _getCurrentSceneSlotKey();
            var activePlaylist = null;
            for (var i = 0; i < playlistsData.playlists.length; i++) {
                if (playlistsData.playlists[i].key === slotKey) {
                    activePlaylist = playlistsData.playlists[i];
                    break;
                }
            }
            if (!activePlaylist && playlistsData.playlists.length > 0) activePlaylist = playlistsData.playlists[0];

            html += '<div class="playlist-hero-section" data-slot="' + slotKey + '">';
            html += '<div class="playlist-hero-header">';
            html += '<span class="playlist-hero-icon">' + (activePlaylist ? activePlaylist.label.split(' ')[0] : '') + '</span>';
            html += '<div class="playlist-hero-info">';
            var _plTitle2 = typeof window.tPlaylist === 'function' ? window.tPlaylist(slotKey) : (activePlaylist ? (window.currentLanguage !== 'chinese' && activePlaylist.label_en ? activePlaylist.label_en : activePlaylist.label).replace(/^[^\s]+\s/, '') : '');
            html += '<h3 class="playlist-hero-title">' + _plTitle2 + '</h3>';
            html += '<p class="playlist-hero-desc">' + (typeof window.tPlaylist === 'function' ? window.tPlaylist(slotKey + 'Desc') : (activePlaylist ? activePlaylist.description : '')) + '</p>';
            html += '</div></div>';
            html += '<div class="playlist-hero-grid">';
            if (activePlaylist && activePlaylist.stations) {
                _sortStationsByLang(activePlaylist.stations);
                for (var j = 0; j < Math.min(activePlaylist.stations.length, 12); j++) {
                    var ps = activePlaylist.stations[j];
                    html += _buildPlaylistCard(ps);
                }
            }
            html += '</div>';
            html += '<button type="button" class="playlist-hero-more-btn" onclick="showAllPlaylists()">'
                 + '查看全部' + (_t('showMore') || '更多') + ' ▸</button>';
            html += '</div>';
        }

        // ---- 发现频道话题分类 ----
        var data = window.DISCOVERY_DATA;
        if (!data || typeof data !== 'object') {
            container.innerHTML = html + '<div class="category-empty">' + (_t('loading') || '加载中...') + '</div>';
            var apiBase = (typeof window.getApiUrl === 'function' ? window.getApiUrl('') : 'https://breezeradio.com.cn/api/v1');
            (typeof window.apiFetch === 'function' ? window.apiFetch(apiBase + '/discovery', {}, 10000) : fetch(apiBase + '/discovery', typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(10000) } : {}))
                .then(function(r) { return r.json(); })
                .then(function(d) { if (d && !d.error) { window.DISCOVERY_DATA = d; _renderDiscoveryPage(container); } })
                .catch(function() { container.innerHTML = html + '<div class="category-empty">' + (_t('noStations') || '暂无数据') + '</div>'; });
            return;
        }
        var savedGroup = '';
        try { savedGroup = localStorage.getItem('brDiscoveryGroup') || ''; } catch(e) {}
        var groupOrder = ['news', 'talk', 'music_all', 'economy', 'technology', 'culture', 'sports', 'entertainment', 'religious', 'general'];
        html += '<div class="discovery-container">';
        groupOrder.forEach(function(gid, idx) {
            var group = data[gid];
            if (!group || !group.stations || !group.stations.length) return;
            var isFirst = (idx === 0);
            var isExpanded = savedGroup ? (savedGroup === gid) : isFirst;
            var stations = group.stations;
            var total = group.count || stations.length;
            html += '<div class="discovery-group' + (isExpanded ? ' expanded' : '') + '" data-group="' + gid + '">';
            html += '<div class="discovery-group-header" onclick="toggleDiscoveryGroup(\'' + gid + '\', this)">';
            html += '<span class="discovery-group-toggle">' + (isExpanded ? '▾' : '▸') + '</span>';
            var tKey = 'grp' + gid.replace(/_([a-z])/g, function(m, c) { return c.toUpperCase(); }).replace(/^[a-z]/, function(c) { return c.toUpperCase(); });
            html += '<span class="discovery-group-name">' + ((window.t || function(k){return k;})(tKey) || group.name || gid) + '</span>';
            html += '<span class="discovery-group-count">' + total + (_t('stationUnit') || '台') + '</span></div>';
            html += '<div class="discovery-group-body"' + (isExpanded ? '' : ' style="display:none"') + '>';
            html += '<div class="discovery-grid">';
            stations.forEach(function(s) { html += _buildDiscoveryCard(s); });
            html += '</div>';
            html += '<button type="button" class="discovery-more-btn" onclick="goDiscoveryToSearch(\'' + gid + '\')">'
                 + '🔍 搜索发现更多' + (_t('showMore') || '') + '</button>';
            html += '</div></div>';
        });
        html += _buildConnectivityHTML() + '</div></div>';
        container.innerHTML = html;
        _bindCategoryItemEvents(container);
    }

    /**
     * 场景歌单电台排序：当前语言语种优先 → 英文 → 其它，同语言组内随机打乱
     */
    function _sortStationsByLang(stations) {
        if (!stations || stations.length < 2) return stations;
        var currentStationLang = window.currentLanguage || 'english';
        // 先随机打乱（Fisher-Yates）
        for (var i = stations.length - 1; i > 0; i--) {
            var j = Math.floor(Math.random() * (i + 1));
            var tmp = stations[i]; stations[i] = stations[j]; stations[j] = tmp;
        }
        // 再按语言分组排序（稳定排序，保持组内随机顺序）
        stations.sort(function(a, b) {
            var la = (a.language || '').toLowerCase();
            var lb = (b.language || '').toLowerCase();
            var pa = la === currentStationLang ? 0 : (la === 'english' ? 1 : 2);
            var pb = lb === currentStationLang ? 0 : (lb === 'english' ? 1 : 2);
            return pa - pb;
        });
        return stations;
    }

    /** 场景歌单卡片 */
    function _buildPlaylistCard(station) {
        var name = _escapeHtml(station.display_name || station.name || '电台');
        var flag = typeof countryToFlag === 'function' ? countryToFlag(station.countrycode || '') : '';
        var delayMs = station.delay_ms || 0;
        var delayCls = typeof delayClass === 'function' ? delayClass(delayMs) : '';
        var url = resolveStreamUrl(station) || '';
        var sid = station.id || station.uuid || '';
        var isFav = (typeof isFavorite === 'function') ? isFavorite({url: station.url, url_resolved: station.url_resolved}) : false;
        return '<button type="button" class="recommend-card playlist-card" data-url="' + url + '" data-station-id="' + sid
            + '" data-station="' + _stationDataAttr(station) + '" data-favicon="' + (station.favicon || '') + '" data-delay-ms="' + delayMs + '" data-countrycode="' + (station.countrycode || '') + '">'
            + window._faviconImgTag(station.favicon, 'recommend-card-icon', '', '', station)
            + _buildTimeSegmentBar(station)
            + '<div class="recommend-card-name" title="' + name + '">' + name + '</div>'
            + '<div class="recommend-card-meta">'
            + (flag ? '<span class="recommend-card-flag">' + flag + '</span>' : '')
            + '<span class="recommend-card-dot ' + delayCls + '" title="延迟: ' + (delayMs > 0 ? delayMs + 'ms' : '--') + '">' + (isFav ? '★' : '●') + '</span>'
            + (window.qualityTagHtml ? window.qualityTagHtml(station) : '')
            + '</div>'
            + '</button>';
    }

    /** 显示所有场景歌单 */
    window.showAllPlaylists = function() {
        var playlistsData = window.PLAYLISTS_DATA;
        if (!playlistsData || !playlistsData.playlists) return;
        var existing = document.querySelector('.all-playlists-overlay');
        if (existing) { existing.remove(); return; }
        var overlay = document.createElement('div');
        overlay.className = 'all-playlists-overlay';
        overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.5);z-index:9999;display:flex;align-items:center;justify-content:center;';
        var panel = document.createElement('div');
        panel.style.cssText = 'background:#fff;border-radius:16px;padding:20px;max-width:90vw;max-height:80vh;overflow-y:auto;width:400px;';
        var html = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">';
        html += '<h3 style="margin:0;font-size:18px;">' + (typeof window.t === 'function' ? window.t('allScenePlaylists') : '🎵 全部场景歌单') + '</h3>';
        html += '<button type="button" onclick="this.closest(\'.all-playlists-overlay\').remove()" style="border:none;background:none;font-size:24px;cursor:pointer;">✕</button>';
        html += '</div>';
        playlistsData.playlists.forEach(function(pl) {
            _sortStationsByLang(pl.stations);
            html += '<div style="margin-bottom:16px;">';
            html += '<h4 style="margin:0 0 8px 0;font-size:16px;">' + pl.label + ' <small style="color:#888;font-weight:normal;">(' + pl.slot + ')</small></h4>';
            html += '<p style="margin:0 0 8px 0;color:#666;font-size:13px;">' + pl.description + '</p>';
            html += '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;">';
            pl.stations.forEach(function(st) {
                html += '<button type="button" class="recommend-card playlist-card" data-url="' + (resolveStreamUrl(st)) + '" data-station-id="' + (st.id || st.uuid) + '" data-station="' + _stationDataAttr(st) + '" data-favicon="' + (st.favicon || '') + '" style="padding:8px;font-size:12px;">';
                html += '<div style="font-weight:bold;margin-bottom:4px;" title="' + _escapeHtml(st.display_name || st.name || '') + '">' + _escapeHtml(st.display_name || st.name || '') + '</div>';
                html += '<div style="color:#888;">' + (st.country || '') + '</div>';
                html += '</button>';
            });
            html += '</div></div>';
        });
        panel.innerHTML = html;
        overlay.appendChild(panel);
        overlay.addEventListener('click', function(e) { if (e.target === overlay) overlay.remove(); });
        document.body.appendChild(overlay);
    };



    window.toggleDiscoveryGroup = function(gid, header) {
        var group = header ? header.closest('.discovery-group') : null;
        if (!group) return;
        var exp = group.classList.contains('expanded');
        var body = group.querySelector('.discovery-group-body');
        var tog = group.querySelector('.discovery-group-toggle');
        if (exp) {
            group.classList.remove('expanded');
            if (body) body.style.display = 'none';
            if (tog) tog.textContent = '▸';
            try { localStorage.removeItem('brDiscoveryGroup'); } catch(e) {}
        } else {
            document.querySelectorAll('.discovery-group').forEach(function(g) {
                g.classList.remove('expanded');
                var b = g.querySelector('.discovery-group-body');
                var t = g.querySelector('.discovery-group-toggle');
                if (b) b.style.display = 'none';
                if (t) t.textContent = '▸';
            });
            group.classList.add('expanded');
            if (body) body.style.display = '';
            if (tog) tog.textContent = '▾';
            try { localStorage.setItem('brDiscoveryGroup', gid); } catch(e) {}
        }
    };

    /**
     * 从发现频道跳转到探索页搜索（预填搜索词并自动执行简单搜索）。
     * 老搜索页（pageSearch）已并入探索页。
     * 注意：AI 搜索现在是独立按钮（_doExploreAISearch），这里不再自动触发语义搜索——
     * 发现频道给的是「jazz/新闻」这类标准词，简单搜索就够；想用大白话再点 AI 按钮。
     */
    window.goDiscoveryToSearch = function(gid) {
        var data = window.DISCOVERY_DATA;
        if (!data || !data[gid]) return;
        var kw = data[gid].search || gid;
        if (typeof window.switchPage === 'function') {
            window.switchPage('explore');
        }
        // 探索页渲染完成后预填关键词并自动搜索（switchPage('explore') 会先 renderExplorePage 重建筛选行）
        setTimeout(function() {
            var input = document.getElementById('exploreKeyword');
            if (input) {
                input.value = kw;
                if (typeof window._doExploreSearch === 'function') window._doExploreSearch();
            }
        }, 60);
    };

    /**
     * 显示分类全部电台（弹窗或页面）
     * @param {string} categoryKey - 分类键
     * @param {string} title - 显示标题
     */
    window.showCategoryAll = function(categoryKey) {
        var _t = function (k, fb) { try { if (typeof window.brT === 'function') return window.brT(k, fb); var s = window.t && window.t(k); if (s && s !== k) return s; } catch (e) {} return fb || k; };
        var titleMap = {
            hot: _t('catHot'), news: _t('catNews'),
            pop: _t('catPop'), classical: _t('catClassical'), jazz: _t('catJazz'),
            rock: _t('catRock'), electronic: _t('catElectronic'), ambient: _t('catAmbient'),
            oldies: _t('catOldies'), country: _t('genreCountry'), latin: _t('genreLatin'),
            hiphop: _t('genreHiphop'), nearby: _t('catNearbyStation')
        };
        var title = titleMap[categoryKey] || categoryKey;

        // 分类匹配规则
        var patterns = {
            'hot': null, // 特殊处理
            'local': null, // 特殊处理
            'news': /news|talk|information|current|headline/i,
            'pop': /pop|top.?40|hit|contemporary/i,
            'classical': /classical|classic|symphony|orchestra|opera|baroque/i,
            'jazz': /jazz|swing|blues|soul|rnb|r&b/i,
            'rock': /rock|metal|punk|alternative|indie|grunge/i,
            'electronic': /electronic|edm|dance|house|techno|trance|dnb|drum.?bass/i,
            'ambient': /ambient|chill|relax|lounge|meditation|sleep|spa|new.?age/i,
            'oldies': /oldies|classic.?hits|retro|60s|70s|80s|90s|vintage/i,
            'country': /country|folk|americana/i,
            'latin': /latin|salsa|bachata|reggaeton|cumbia/i,
            'hiphop': /hip.?hop|rap|trap|rnb|r&b/i
        };

        var filteredStations = [];

        if (categoryKey === 'hot' || categoryKey === 'localHot') {
            // 全球/本地热点：使用 TOP_DURATION_STATIONS
            var topData = window.TOP_DURATION_STATIONS || [];
            if (categoryKey === 'localHot') {
                var _geoCC2 = (window.USER_LOCATION && window.USER_LOCATION.country) || null;
                if (_geoCC2) {
                    var _geoUp2 = _geoCC2.toUpperCase();
                    filteredStations = topData.filter(function(s) { return s && (s.countrycode || '').toUpperCase() === _geoUp2; });
                    // 本国未进入全球前 50 → 从全量电台按本国筛选并按点击量降序（保持“本地”口径）
                    if (!filteredStations.length) {
                        filteredStations = (window.stations || [])
                            .filter(function(s) { return s && (s.countrycode || '').toUpperCase() === _geoUp2; })
                            .sort(function(a, b) { return (b.clickcount || 0) - (a.clickcount || 0); });
                    }
                } else {
                    filteredStations = topData;  // 无定位：本地热播退化为全球热播
                }
            } else {
                filteredStations = topData;
            }
            // 热播「查看全部」同样收敛到 HOT_MAX，与推荐页栏目数量保持一致
            filteredStations = filteredStations.slice(0, HOT_MAX);
        } else if (categoryKey === 'local') {
            var _geoCC3 = (window.USER_LOCATION && window.USER_LOCATION.country) || null;
            if (_geoCC3) {
                filteredStations = (window.stations || [])
                    .filter(function(s) { return s && (s.countrycode || '').toUpperCase() === _geoCC3.toUpperCase(); })
                    .sort(function(a, b) { return (b.clickcount || 0) - (a.clickcount || 0); });
            } else {
                filteredStations = (window.stations || []);
            }
        } else if (categoryKey === 'nearby') {
            // 附近电台：使用 IP 定位查询缓存的全量结果
            filteredStations = (window.NEARBY_STATIONS || []).slice();
        } else if (patterns[categoryKey]) {
            var pattern = patterns[categoryKey];
            filteredStations = (window.stations || [])
                .filter(function(s) {
                    var tags = (s.tags || '').toLowerCase();
                    return pattern.test(tags);
                })
                .sort(function(a, b) { return (b.clickcount || 0) - (a.clickcount || 0); });
        }

        if (filteredStations.length === 0) {
            if (window.showToast) {
                window.showToast('暂无' + title + '电台', 'info', 2000);
            }
            return;
        }

        // 创建全屏弹窗显示
        var overlay = document.createElement('div');
        overlay.className = 'category-all-overlay';
        overlay.setAttribute('data-category-key', categoryKey);
        overlay.innerHTML = '<div class="category-all-panel">'
            + '<div class="category-all-header">'
            + '<button class="category-all-close" onclick="this.closest(\'.category-all-overlay\').remove()">✕</button>'
            + '<h3>' + title + '</h3>'
            + '<span class="category-all-count">' + filteredStations.length + '个电台</span>'
            + '</div>'
            + '<div class="category-all-list">'
            + filteredStations.map(function(station, idx) {
                var name = station.display_name || station.name || '电台';
                var flag = countryToFlag(station.countrycode || '');
                var language = station.language || '';
                var delayMs = station.delay_ms || 0;
                var delayCls = delayClass(delayMs);

                return '<div class="category-all-item" data-url="' + (resolveStreamUrl(station) || '') + '" data-station-id="' + (station.id || station.station_uuid || station.station_id || '') + '" data-station="' + _stationDataAttr(station) + '" data-favicon="' + (station.favicon || '') + '" data-delay-ms="' + delayMs + '" data-countrycode="' + (station.countrycode || '') + '">'
                    + window._faviconImgTag(station.favicon, 'category-all-icon', '', '', station)
                    + '<div class="category-all-info">'
                    + '<div class="category-all-name">' + name + '</div>'
                    + '<div class="category-all-meta">'
                    + (flag ? '<span>' + flag + '</span> ' : '')
                    + (language ? '<span>' + language + '</span> ' : '')
                    + (window.qualityTagHtml ? window.qualityTagHtml(station) + ' ' : '')
                    + '<span class="' + delayCls + '">⏱' + (delayMs > 0 ? delayMs + 'ms' : '--ms') + '</span>'
                    + '</div></div></div>';
            }).join('')
            + '</div></div>';

        var _existingOverlay = document.querySelector('.category-all-overlay');
        if (_existingOverlay) _existingOverlay.remove();
        document.body.appendChild(overlay);

        // 绑定点击事件
        overlay.querySelectorAll('.category-all-item').forEach(function(item) {
            item.addEventListener('click', function() {
                var url = item.getAttribute('data-url');
                if (!url) return;

                var idx = -1;
                for (var i = 0; i < (window.stations || []).length; i++) {
                    var s = window.stations[i];
                    if (s && (s.url_resolved === url || s.url === url)) {
                        idx = i;
                        break;
                    }
                }

                if (idx >= 0 && typeof window.playStation === 'function') {
                    window.playStation(idx);
                    setTimeout(function() {
                        if (window.stations[idx]) window.openStationPlayerPage(window.stations[idx], idx);
                    }, 350);
                } else if (typeof window.playStationByUrl === 'function') {
                    var nameEl = item.querySelector('.category-all-name');
                    var name = nameEl ? nameEl.textContent : '';
                    var favicon = item.getAttribute('data-favicon') || '';
                    var catStationId = item.getAttribute('data-station-id') || '';
                    var _dms = parseInt(item.getAttribute('data-delay-ms')) || 0;
                    var _cc = item.getAttribute('data-countrycode') || '';
                    window.playStationByUrl(url, name, favicon, catStationId,
                        (_dms > 0 || _cc) ? { delay_ms: _dms, countrycode: _cc } : null);
                    setTimeout(function() { overlay.remove(); }, 100);
                    return;
                }
                overlay.remove();
            });
        });

        // 点击背景关闭
        overlay.addEventListener('click', function(e) {
            if (e.target === overlay) {
                overlay.remove();
            }
        });
    };

    // ============ 探索页（更多） ============

    // 磁贴分组（手风琴）：标题行可点按/键盘 Enter/Space 折叠展开；默认仅展开首组（场景）
    function _exploreGroupHtml(gridId, title, open) {
        return '<div class="explore-tiles-group' + (open ? '' : ' collapsed') + '">'
            + '<div class="explore-tiles-group-title" role="button" tabindex="0" aria-expanded="' + (open ? 'true' : 'false')
            + '" onclick="_exploreToggleGroup(this)" onkeydown="_exploreGroupKey(event,this)">'
            + title + '<span class="explore-group-chevron" aria-hidden="true">▾</span></div>'
            + '<div class="explore-tiles-grid" id="' + gridId + '"></div>'
            + '</div>';
    }
    // 分段控件切换（1478）：类型 / 地区 / 语种 三块磁贴网格互斥显示
    window._exploreSegPick = function (key) {
        var map = { cat: 'exploreTilesCat', cont: 'exploreTilesContinent', lang: 'exploreTilesLang' };
        window.__exploreSegEmpty = window.__exploreSegEmpty || {};
        Object.keys(map).forEach(function (k) {
            var g = document.getElementById(map[k]);
            if (!g) return;
            var empty = !!window.__exploreSegEmpty[k];
            g.style.display = (k === key && !empty) ? '' : 'none';
        });
        var btns = document.querySelectorAll('.explore-seg-btn');
        Array.prototype.forEach.call(btns, function (b) {
            b.classList.toggle('is-on', b.getAttribute('data-seg') === key);
        });
        try { localStorage.setItem('brExploreSeg', key); } catch (e) {}
    };

    // 手风琴切换：展开一组前先收起同墙其它组；点已展开组的标题可收起（允许全部收起）
    window._exploreToggleGroup = function(titleEl) {
        var group = titleEl && titleEl.closest ? titleEl.closest('.explore-tiles-group') : null;
        if (!group) return;
        var willOpen = group.classList.contains('collapsed');
        var wall = group.parentElement;
        if (wall && wall.querySelectorAll) {
            wall.querySelectorAll('.explore-tiles-group').forEach(function(g) {
                g.classList.add('collapsed');
                var t = g.querySelector('.explore-tiles-group-title');
                if (t) t.setAttribute('aria-expanded', 'false');
            });
        }
        if (willOpen) {
            group.classList.remove('collapsed');
            titleEl.setAttribute('aria-expanded', 'true');
        }
    };
    window._exploreGroupKey = function(e, titleEl) {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        window._exploreToggleGroup(titleEl);
    };
    window._exploreQuickChip = function(category) {
        if (typeof window.goExploreWithFilter === 'function') {
            window.goExploreWithFilter('category', category);
        }
    };
    window._syncExploreClear = function() {
        var input = document.getElementById('exploreKeyword');
        var clear = document.getElementById('exploreClearBtn');
        if (input && clear) clear.classList.toggle('pl-show', !!input.value.trim());
    };
    window._clearExploreKeyword = function() {
        var input = document.getElementById('exploreKeyword');
        if (input) { input.value = ''; input.focus(); }
        window._syncExploreClear();
        _exploreState.keyword = '';
    };

    function _renderExplorePage(container) {
        if (!container) return;
        var _t = function (k, fb) { try { if (typeof window.brT === 'function') return window.brT(k, fb); var s = window.t && window.t(k); if (s && s !== k) return s; } catch (e) {} return fb || k; };
        var apiBase = (typeof window.getApiUrl === 'function') ? window.getApiUrl('').replace(/\/+$/, '') : 'https://breezeradio.com.cn/api/v1';

        // 进入探索页：默认清空预设筛选（语言/地区/分类/关键词）；
        // 但本容器内有进行中的搜索结果时（用户未点「重置」）→ 保留状态与结果（搜索结果显示后保持，仅重置才清空）
        var prevResults = container.querySelector ? container.querySelector('#exploreResults') : null;
        var keepActive = !!(prevResults && prevResults.querySelector('.category-card, .explore-result-header, .explore-empty'));
        var prevKw = container.querySelector ? container.querySelector('#exploreKeyword') : null;
        var prevKwValue = prevKw ? prevKw.value : '';
        if (!keepActive) {
            _exploreState = { country: null, countryName: null, state: null, category: '', language: '', continent: '', view: 'tiles' };
            _RW_EXPLORE_TILE_STATE = _rwEmptyTileState();
        }

        // 先搜索、再探索：搜索框是首屏主角；场景 chip 一键出结果；类型/地区磁贴墙在其下。
        // 1475：探索页「快速筛选」行（音乐/新闻/谈话/体育/财经/儿童）已删除——类型磁贴墙已覆盖同一入口
        // 电台工坊（本地库形态）：探索页只保留「本地电台库搜索」。
        // 磁贴墙（类型/地区/语种，依赖 /continents、/categories、/languages 云统计）与
        // AI「大白话」语义搜索（依赖 /ai/semantic-search）在本地库下都无数据源，已下架。
        // 0.18.1：新增「国家 / 语言 / 类型」横向筛选行（数据源全部来自本地库，无网络）。
        var filterBarHtml = _buildExploreFilterBarHtml();
        var html = '<div class="explore-container">'
            + '<div class="serif-group-title serif-accent-bar" style="margin-bottom:16px;">' + _t('exploreTitle', '探索') + '<span class="serif-group-title-sub">' + _t('exploreSub', '按类型、地区、语种浏览本地电台') + '</span></div>'
            + _rwExploreTileHtml()
            + filterBarHtml
            + '<div class="explore-section explore-search-card">'
            + '  <div class="explore-search-hero">'
            + '    <div class="explore-search-field">'
            + '      <input class="explore-input" id="exploreKeyword" placeholder="' + _t('explorePlaceholder') + '" aria-label="' + _t('exploreKeyword') + '" oninput="_syncExploreClear()" onkeypress="if(event.key===\'Enter\') _doExploreSearch()">'
            + '      <button type="button" class="explore-clear-btn" id="exploreClearBtn" aria-label="' + _t('exploreClear', '清空') + '" onclick="_clearExploreKeyword()">×</button>'
            + '    </div>'
            + '  </div>'
            + '  <div class="explore-search-meta">'
            + '    <button class="explore-search-btn" id="exploreSearchBtn" onclick="_doExploreSearch()">' + _t('exploreSearch') + '</button>'
            + '    <button class="explore-reset-link" id="exploreResetBtn" onclick="_resetExploreFilters()">' + _t('exploreReset') + '</button>'
            + '  </div>'
            + '</div>'
            + '<div class="explore-results" id="exploreResults"></div>';

        container.innerHTML = html + _buildConnectivityHTML();

        // 搜索结果持久：本容器原有进行中搜索结果（未点「重置」）→ 迁回新建容器并恢复关键词
        if (keepActive && prevResults) {
            var newRes = container.querySelector('#exploreResults');
            if (newRes) newRes.replaceWith(prevResults);
            var newKw = container.querySelector('#exploreKeyword');
            if (newKw) newKw.value = prevKwValue || (_exploreState.keyword || '');
        }

        // 本地库形态：无磁贴墙、无 AI 锁。仅同步清空按钮态。
        if (typeof window._syncExploreClear === 'function') window._syncExploreClear();
        // 异步刷新探索页筛选选项（国家/语言/类型）
        if (typeof window._refreshExploreFilterOptions === 'function') window._refreshExploreFilterOptions();
        // 渲染本地磁贴墙（类型/地区/语言 + 大洲→国家→省州两级下钻）
        _renderExploreTileWallLocal();
        // 按当前磁贴状态重建墙/下钻可见性（keepActive 时恢复下钻区）
        _rwApplyTileState();
    }

    // 供底部导航「搜索」页调用：渲染到独立的探索页容器
    window.renderExplorePage = function() {
        var container = document.getElementById('pageExplore');
        if (container) _renderExplorePage(container);
    };

    // P2（2026-11-07 插入修正）：「搜索」统一触发 —— AI 选项开启且为 VIP 时走 AI 语义搜索，否则普通搜索
    window._exploreAiPrefOn = function() {
        try {
            if (localStorage.getItem('brExploreAiOpt') !== '1') return false;
        } catch (e) { return false; }
        if ((typeof window.isAISearchEnabled === 'function') && !window.isAISearchEnabled()) return false;
        return !!(window.Entitlement && window.Entitlement.isVip && window.Entitlement.isVip());
    };
    // 电台工坊（本地库形态）：搜索统一走本地电台库，不再路由到云端 AI 语义搜索。
    window._doExploreSearchUnified = function() {
        window._doExploreSearch();
    };
    window._setExploreAiPref = function(on) {
        try { localStorage.setItem('brExploreAiOpt', on ? '1' : '0'); } catch (e) {}
        if (typeof window._syncExploreAiLock === 'function') window._syncExploreAiLock();
    };

    // 重置所有探索筛选条件（磁贴墙/筛选栏/关键词），并清空结果
    window._resetExploreFilters = function() {
        _exploreState = { country: null, countryName: null, state: null, category: '', language: '', continent: '', view: 'tiles' };
        _RW_EXPLORE_TILE_STATE = _rwEmptyTileState();
        // 关闭筛选栏浮层（点页面其它处也会关）
        var overlay = document.querySelector('.explore-filter-overlay');
        if (overlay) overlay.remove();
        document.removeEventListener('click', _closeExploreFilterPicker);
        var kw = document.getElementById('exploreKeyword');
        if (kw) kw.value = '';
        var results = document.getElementById('exploreResults');
        if (results) results.innerHTML = '';
        // 回到磁贴墙视图（隐藏下钻/chips，恢复磁贴墙显示 + 同步搜索状态）
        _rwApplyTileState();
        if (typeof window._syncExploreClear === 'function') window._syncExploreClear();
    };


    // ============ 探索页筛选状态 ============

    var _exploreState = { country: null, countryName: null, state: null, category: '', language: '', continent: '', view: 'tiles' };
    // ============ 探索页本地筛选栏（国家 / 语言 / 类型） ============
    // 数据源：window.stations（本地导入的电台库），零网络；
    // 选项超过 5 个时，下拉列表顶端显示搜索输入框，支持自动匹配过滤。

    var _exploreFilterOptions = { country: [], language: [], type: [] };
    var _exploreFilterLocalRows = [];

    function _ensureLocalRowsLoaded() {
        if (_exploreFilterLocalRows.length) return Promise.resolve();
        if (!window.LocalDB || typeof window.LocalDB.getAll !== 'function') return Promise.resolve();
        return window.LocalDB.getAll().then(function (rows) {
            _exploreFilterLocalRows = rows || [];
        }).catch(function () {});
    }

    function _loadLocalRows() {
        _ensureLocalRowsLoaded().then(function () {
            _applyExploreFilterOptions();
        });
    }

    function _localStationList() {
        var arr = Array.isArray(window.stations) ? window.stations : [];
        if (arr.length) return arr;
        return _exploreFilterLocalRows;
    }

    function _distinctLocal(fieldKey) {
        var seen = {};
        var out = [];
        // 国家码一律大写（数据口径）；语言/标签保留小写（与库中实际存储口径一致，否则搜索大小写匹配失败）
        var normalize = (fieldKey === 'countrycode')
            ? function (raw) { return raw.toUpperCase(); }
            : function (raw) { return raw.toLowerCase(); };
        _localStationList().forEach(function (s) {
            if (!s) return;
            var rawList = String(s[fieldKey] || '').split(/[,;\s]+/).filter(Boolean);
            rawList.forEach(function (raw) {
                raw = raw.trim();
                if (!raw) return;
                var key = normalize(raw);
                if (key === 'xx' || key === '??' || key === 'other' || key === 'others' || key === 'none') return;
                if (seen[key]) return;
                seen[key] = true;
                out.push({ value: key, label: key });
            });
        });
        out.sort(function (a, b) {
            var al = a.label.toLowerCase(), bl = b.label.toLowerCase();
            if (al < bl) return -1;
            if (al > bl) return 1;
            return 0;
        });
        return out;
    }

    // 注意：本文件处于顶层脚本作用域，`function _refreshExploreFilterOptions` 会挂到 window，
    // 若再用 window._refreshExploreFilterOptions = 覆盖同名绑定，函数体内部对自身的调用会
    // 递归指向被覆盖的包装函数 → 无限微任务循环（主线程 100% CPU，真机 WebContent 被杀）。
    // 因此实现体固定命名为 _applyExploreFilterOptions，对外包装只做「读库 → 应用」。
    function _applyExploreFilterOptions() {
        _exploreFilterOptions.country = _distinctLocal('countrycode');
        _exploreFilterOptions.language = _distinctLocal('language');
        _exploreFilterOptions.type = _distinctLocal('tags');
        var cNames = (window.t || function (k) { return k; })('countryNames') || {};
        _exploreFilterOptions.country = _exploreFilterOptions.country.map(function (o) {
            if (cNames[o.value]) o.label = cNames[o.value];
            return o;
        });
        if (typeof console !== 'undefined') {
            console.log('[explore-filter] refresh', {
                stations: _localStationList().length,
                localRows: _exploreFilterLocalRows.length,
                country: _exploreFilterOptions.country.length,
                language: _exploreFilterOptions.language.length,
                type: _exploreFilterOptions.type.length
            });
        }
        _renderExploreFilterBarButtons();
    }

    // 对外暴露：异步刷新（先读本地库再刷新）
    window._refreshExploreFilterOptions = function () {
        _ensureLocalRowsLoaded().then(function () {
            _applyExploreFilterOptions();
        });
    };

    function _buildExploreFilterBarHtml() {
        var _t = function (k, fb) { try { if (typeof window.brT === 'function') return window.brT(k, fb); var s = window.t && window.t(k); if (s && s !== k) return s; } catch (e) {} return fb || k; };
        _applyExploreFilterOptions();
        var defs = [
            { key: 'country', icon: '🌐', labelKey: 'exploreFilterCountry', fb: '国家', options: _exploreFilterOptions.country },
            { key: 'language', icon: '🌐', labelKey: 'exploreFilterLanguage', fb: '语言', options: _exploreFilterOptions.language },
            { key: 'type', icon: '🎯', labelKey: 'exploreFilterType', fb: '类型', options: _exploreFilterOptions.type }
        ];
        var html = '<div class="explore-filter-bar" id="exploreFilterBar">';
        defs.forEach(function (d) {
            var active = _rwFilterBarActive(d.key) || '';
            var label = active
                ? (d.options.find(function (o) { return o.value === active; }) || {}).label || active
                : _t(d.labelKey, d.fb);
            html += '<div class="explore-filter-item" data-filter-key="' + d.key + '" data-filter-active="' + _escapeHtml(active) + '">'
                + '<button type="button" class="explore-filter-btn' + (active ? ' active' : '') + '" id="explore' + d.key + 'Btn" onclick="_openExploreFilterPicker(\'' + d.key + '\')">'
                + '<span class="explore-filter-icon">' + d.icon + '</span>'
                + '<span class="explore-filter-label" id="explore' + d.key + 'Label">' + _escapeHtml(label) + '</span>'
                + '<span class="explore-filter-chev">▾</span></button>'
                + '</div>';
        });
        html += '</div>';
        return html;
    }

    function _renderExploreFilterBarButtons() {
        var _t = function (k, fb) { try { if (typeof window.brT === 'function') return window.brT(k, fb); var s = window.t && window.t(k); if (s && s !== k) return s; } catch (e) {} return fb || k; };
        ['country', 'language', 'type'].forEach(function (key) {
            var btn = document.getElementById('explore' + key + 'Btn');
            if (!btn) return;
            var active = _rwFilterBarActive(key) || '';
            var item = (key === 'country' ? _exploreFilterOptions.country
                : key === 'language' ? _exploreFilterOptions.language
                : _exploreFilterOptions.type).find(function (o) { return o.value === active; });
            var label = active ? ((item && item.label) || active) : _t(key === 'country' ? 'exploreFilterCountry' : key === 'language' ? 'exploreFilterLanguage' : 'exploreFilterType',
                key === 'country' ? '国家' : key === 'language' ? '语言' : '类型');
            var span = document.getElementById('explore' + key + 'Label');
            if (span) span.textContent = label;
            btn.classList.toggle('active', !!active);
            var wrap = btn.closest('.explore-filter-item');
            if (wrap) wrap.setAttribute('data-filter-active', active);
        });
    }

    window._openExploreFilterPicker = function (key) {
        var _t = function (k, fb) { try { if (typeof window.brT === 'function') return window.brT(k, fb); var s = window.t && window.t(k); if (s && s !== k) return s; } catch (e) {} return fb || k; };
        var existing = document.querySelector('.explore-filter-overlay');
        if (existing) { existing.remove(); return; }

        var labels = { country: 'exploreFilterCountry', language: 'exploreFilterLanguage', type: 'exploreFilterType' };
        var fallback = { country: '国家', language: '语言', type: '类型' };
        var title = _t(labels[key], fallback[key]);
        var placeholder = _t('exploreFilterSearchPh', '输入筛选…');
        var options = key === 'country' ? _exploreFilterOptions.country
            : key === 'language' ? _exploreFilterOptions.language
            : _exploreFilterOptions.type;
        var withSearch = options.length > 5;

        var overlay = document.createElement('div');
        overlay.className = 'explore-filter-overlay';
        var items = options.slice();
        // 在列表顶端加「不限」
        items = [{ value: '', label: _t('exploreAll', '不限') }].concat(items);

        overlay.innerHTML =
            '<div class="explore-picker explore-filter-picker" role="listbox" aria-label="' + _escapeHtml(title) + '">'
            + '<div class="explore-picker-header">'
            + '<span class="explore-picker-title">' + _escapeHtml(title) + '</span>'
            + (withSearch ? '<input class="explore-picker-search" id="exploreFilterSearch_' + key + '" placeholder="' + _escapeHtml(placeholder) + '" oninput="_filterExploreFilterList(\'' + key + '\', this.value)" autofocus>' : '')
            + '<button class="explore-picker-close" onclick="this.closest(\'.explore-filter-overlay\').remove()">✕</button>'
            + '</div>'
            + '<div class="explore-picker-list" id="exploreFilterList_' + key + '"></div>'
            + '</div>';

        var host = document.getElementById('exploreFilterBar');
        if (host) host.appendChild(overlay);
        else {
            var section = document.querySelector('.explore-section');
            if (section) section.appendChild(overlay);
        }

        function render(q) {
            var list = document.getElementById('exploreFilterList_' + key);
            if (!list) return;
            var query = String(q || '').trim().toLowerCase();
            var filtered = items.filter(function (o) {
                if (!query) return true;
                return o.value.toLowerCase().indexOf(query) >= 0 || o.label.toLowerCase().indexOf(query) >= 0;
            });
            if (!filtered.length) {
                list.innerHTML = '<div class="explore-picker-empty">' + _t('exploreFilterNoMatch', '无匹配项') + '</div>';
                return;
            }
            list.innerHTML = filtered.map(function (o) {
                var activeCls = (_rwFilterBarActive(key) === o.value) ? ' explore-picker-item-active' : '';
                var display = o.value ? o.label : _t('exploreAll', '不限');
                var escLabel = _escapeHtml(String(display));
                var escValue = _escapeHtml(String(o.value));
                return '<div class="explore-picker-item' + activeCls + '" role="option" onclick="_selectExploreFilter(\'' + key + '\', \'' + escValue + '\')">'
                    + '<span class="explore-picker-name">' + escLabel + '</span></div>';
            }).join('');
        }

        render('');

        setTimeout(function () {
            document.addEventListener('click', _closeExploreFilterPicker);
        }, 0);

        var searchEl = document.getElementById('exploreFilterSearch_' + key);
        if (searchEl) setTimeout(function () { searchEl.focus(); }, 50);
    };

    window._filterExploreFilterList = function (key, val) {
        var items = key === 'country' ? _exploreFilterOptions.country
            : key === 'language' ? _exploreFilterOptions.language
            : _exploreFilterOptions.type;
        var all = [{ value: '', label: (window.t || function (k, fb) { return fb || k; })('exploreAll', '不限') }].concat(items);
        var query = String(val || '').trim().toLowerCase();
        var filtered = all.filter(function (o) {
            if (!query) return true;
            return o.value.toLowerCase().indexOf(query) >= 0 || o.label.toLowerCase().indexOf(query) >= 0;
        });
        var list = document.getElementById('exploreFilterList_' + key);
        if (!list) return;
        if (!filtered.length) {
            list.innerHTML = '<div class="explore-picker-empty">' + (window.t || function (k, fb) { return fb || k; })('exploreFilterNoMatch', '无匹配项') + '</div>';
            return;
        }
        list.innerHTML = filtered.map(function (o) {
            var activeCls = (_rwFilterBarActive(key) === o.value) ? ' explore-picker-item-active' : '';
            var display = o.value ? o.label : (window.t || function (k, fb) { return fb || k; })('exploreAll', '不限');
            var escLabel = _escapeHtml(String(display));
            var escValue = _escapeHtml(String(o.value));
            return '<div class="explore-picker-item' + activeCls + '" role="option" onclick="_selectExploreFilter(\'' + key + '\', \'' + escValue + '\')">'
                + '<span class="explore-picker-name">' + escLabel + '</span></div>';
        }).join('');
    };

    window._selectExploreFilter = function (key, value) {
        value = value ? String(value) : '';
        var s = _RW_EXPLORE_TILE_STATE;
        var _t = function (k, fb) { try { if (typeof window.brT === 'function') return window.brT(k, fb); var s = window.t && window.t(k); if (s && s !== k) return s; } catch (e) {} return fb || k; };
        if (key === 'country') {
            if (value) {
                s.country = value.toUpperCase();
                s.countryName = (_exploreFilterOptions.country.find(function (o) { return o.value === s.country; }) || {}).label
                    || (window.t ? (window.t('countryNames') || {})[s.country] : '') || s.country;
                s.continent = _rwContinentOf(s.country);
                s.state = '';
            } else {
                s.country = null;
                s.countryName = null;
                s.continent = '';
                s.state = '';
            }
        } else if (key === 'language') {
            s.language = value;
        } else if (key === 'type') {
            s.type = value;
        }
        // 有任何筛选即进列表视图（chips 回退）；全清回磁贴墙
        s.view = (s.country || s.state || s.type || s.language) ? 'list' : 'tiles';
        _closeExploreFilterPicker();
        _rwApplyTileState();
        if (typeof window._doExploreSearch === 'function') window._doExploreSearch();
    };

    window._closeExploreFilterPicker = function (e) {
        var overlay = document.querySelector('.explore-filter-overlay');
        if (e && e.target && overlay && overlay.contains(e.target)) return;
        if (overlay) overlay.remove();
        document.removeEventListener('click', _closeExploreFilterPicker);
    };

    // 页面重建时同步一次；并预读本地库行，确保选项及时填充
    (function initExploreFilter() {
        if (typeof document === 'undefined') return;
        _loadLocalRows();
        if (document.readyState === 'complete') {
            _renderExploreFilterBarButtons();
        } else {
            document.addEventListener('DOMContentLoaded', function () {
                _renderExploreFilterBarButtons();
            });
        }
    })();

    // ============ 探索页本地磁贴墙（类型/地区/语种 + 大洲→国家→省州两级下钻）============
    // 照搬 BR 探索页形式，数据源全部本地聚合（window.stations + LocalDB），零网络。
    // 状态机：tiles → countries → states → list（列表视图顶部 chips 逐级回退）
    //   - tiles：三段磁贴墙（类型 / 地区 / 语种），磁贴点击进对应下钻/列表
    //   - countries：大洲 → 国家磁贴层（搜索框可过滤）
    //   - states：国家 → 省/州磁贴层（≥3 个有效省/州才下钻，否则直进列表）
    //   - list：电台列表 + chips 筛选条（国家/省州/类型/语种），逐级回退

    var _RW_COUNTRY_TO_CONTINENT = {
        // 亚洲（含西亚 / 中亚 / 中东）
        AF: 'asia', AM: 'asia', AZ: 'asia', BH: 'asia', BD: 'asia', BT: 'asia',
        BN: 'asia', KH: 'asia', CN: 'asia', CY: 'asia', GE: 'asia', HK: 'asia',
        IN: 'asia', ID: 'asia', IR: 'asia', IQ: 'asia', IL: 'asia', JP: 'asia',
        JO: 'asia', KZ: 'asia', KW: 'asia', KG: 'asia', LA: 'asia', LB: 'asia',
        MY: 'asia', MV: 'asia', MN: 'asia', MM: 'asia', MO: 'asia', NP: 'asia',
        KP: 'asia', OM: 'asia', PK: 'asia', PS: 'asia', PH: 'asia', QA: 'asia',
        SA: 'asia', SG: 'asia', KR: 'asia', LK: 'asia', SY: 'asia', TW: 'asia',
        TJ: 'asia', TH: 'asia', TL: 'asia', TR: 'asia', TM: 'asia', AE: 'asia',
        UZ: 'asia', VN: 'asia', YE: 'asia', IO: 'asia',
        // 欧洲
        AL: 'europe', AD: 'europe', AT: 'europe', BY: 'europe', BE: 'europe',
        BA: 'europe', BG: 'europe', HR: 'europe', CZ: 'europe', DK: 'europe',
        EE: 'europe', FI: 'europe', FR: 'europe', DE: 'europe', HU: 'europe',
        IS: 'europe', IE: 'europe', LV: 'europe', LI: 'europe', LT: 'europe',
        LU: 'europe', MT: 'europe', MD: 'europe', MC: 'europe', ME: 'europe',
        NL: 'europe', MK: 'europe', NO: 'europe', PL: 'europe', PT: 'europe',
        RO: 'europe', RU: 'europe', SM: 'europe', RS: 'europe', SK: 'europe',
        SI: 'europe', ES: 'europe', SE: 'europe', CH: 'europe', UA: 'europe',
        GB: 'europe', VA: 'europe', XK: 'europe', AX: 'europe', FO: 'europe',
        GI: 'europe', GG: 'europe', IM: 'europe', JE: 'europe', GR: 'europe',
        IT: 'europe',
        // 非洲
        DZ: 'africa', AO: 'africa', BJ: 'africa', BW: 'africa', BF: 'africa',
        BI: 'africa', CV: 'africa', CM: 'africa', CF: 'africa', TD: 'africa',
        KM: 'africa', CG: 'africa', CD: 'africa', CI: 'africa', DJ: 'africa',
        EG: 'africa', GQ: 'africa', ER: 'africa', SZ: 'africa', ET: 'africa',
        GA: 'africa', GM: 'africa', GH: 'africa', GN: 'africa', GW: 'africa',
        KE: 'africa', LS: 'africa', LR: 'africa', LY: 'africa', MG: 'africa',
        MW: 'africa', ML: 'africa', MR: 'africa', MU: 'africa', MA: 'africa',
        MZ: 'africa', NA: 'africa', NE: 'africa', NG: 'africa', RW: 'africa',
        ST: 'africa', SN: 'africa', SC: 'africa', SL: 'africa', SO: 'africa',
        ZA: 'africa', SS: 'africa', SD: 'africa', TZ: 'africa', TG: 'africa',
        TN: 'africa', UG: 'africa', EH: 'africa', ZM: 'africa', ZW: 'africa',
        // 北美洲
        AG: 'north_america', BS: 'north_america', BB: 'north_america',
        BZ: 'north_america', CA: 'north_america', CR: 'north_america',
        CU: 'north_america', DM: 'north_america', DO: 'north_america',
        SV: 'north_america', GD: 'north_america', GT: 'north_america',
        HT: 'north_america', HN: 'north_america', JM: 'north_america',
        MX: 'north_america', NI: 'north_america', PA: 'north_america',
        KN: 'north_america', LC: 'north_america', VC: 'north_america',
        TT: 'north_america', US: 'north_america', GL: 'north_america',
        BM: 'north_america', KY: 'north_america', AW: 'north_america',
        CW: 'north_america', SX: 'north_america', PR: 'north_america',
        VI: 'north_america', PM: 'north_america', AI: 'north_america',
        MS: 'north_america', VG: 'north_america',
        // 南美洲
        AR: 'south_america', BO: 'south_america', BR: 'south_america',
        CL: 'south_america', CO: 'south_america', EC: 'south_america',
        GY: 'south_america', PY: 'south_america', PE: 'south_america',
        SR: 'south_america', UY: 'south_america', VE: 'south_america',
        BQ: 'south_america',
        // 大洋洲
        AU: 'oceania', FJ: 'oceania', KI: 'oceania', MH: 'oceania',
        FM: 'oceania', NR: 'oceania', NZ: 'oceania', PW: 'oceania',
        VU: 'oceania', NC: 'oceania', PF: 'oceania', TO: 'oceania',
        WF: 'oceania', AS: 'oceania', GU: 'oceania', MP: 'oceania'
    };

    var _RW_TILE_CONT_META = [
        { value: 'asia', labelKey: 'contAsia', fb: '亚洲', emoji: '🌏', grad: ['#1565c0', '#64b5f6'] },
        { value: 'europe', labelKey: 'contEurope', fb: '欧洲', emoji: '🌍', grad: ['#6a1b9a', '#ba68c8'] },
        { value: 'africa', labelKey: 'contAfrica', fb: '非洲', emoji: '🌍', grad: ['#ef6c00', '#ffb74d'] },
        { value: 'north_america', labelKey: 'contNorthAmerica', fb: '北美洲', emoji: '🌎', grad: ['#00838f', '#4dd0e1'] },
        { value: 'south_america', labelKey: 'contSouthAmerica', fb: '南美洲', emoji: '🌎', grad: ['#2e7d32', '#a5d6a7'] },
        { value: 'oceania', labelKey: 'contOceania', fb: '大洋洲', emoji: '🌏', grad: ['#c62828', '#ef5350'] }
    ];

    var _RW_TILE_CAT_META = [
        { value: 'news', labelKey: 'exploreNews', fb: '新闻', emoji: '📰', grad: ['#c62828', '#ef5350'] },
        { value: 'talk', labelKey: 'exploreTalk', fb: '谈话', emoji: '💬', grad: ['#ef6c00', '#ffb74d'] },
        { value: 'music_all', labelKey: 'exploreMusic', fb: '音乐', emoji: '🎵', grad: ['#4527a0', '#b39ddb'] },
        { value: 'sports', labelKey: 'exploreSports', fb: '体育', emoji: '⚽', grad: ['#1b5e20', '#81c784'] },
        { value: 'religious', labelKey: 'exploreReligious', fb: '宗教', emoji: '🙏', grad: ['#4a148c', '#9575cd'] },
        { value: 'entertainment', labelKey: 'exploreEntertainment', fb: '娱乐', emoji: '🎬', grad: ['#303f9f', '#7986cb'] },
        { value: 'economy', labelKey: 'exploreEconomy', fb: '财经', emoji: '💰', grad: ['#b8860b', '#ffca28'] },
        { value: 'technology', labelKey: 'exploreTech', fb: '科技', emoji: '💻', grad: ['#00838f', '#4dd0e1'] },
        { value: 'culture', labelKey: 'exploreCulture', fb: '文化', emoji: '🎭', grad: ['#ad1457', '#f06292'] },
        { value: 'kids', labelKey: 'exploreKids', fb: '儿童', emoji: '🧸', grad: ['#e65100', '#ffca28'] },
        { value: 'general', labelKey: 'exploreGeneral', fb: '综合', emoji: '📡', grad: ['#263238', '#90a4ae'] }
    ];

    var _RW_TILE_LANG_META = [
        { value: 'chinese', labelKey: '', fb: '中文', emoji: '文', grad: ['#e74c3c', '#f39c12'] },
        { value: 'english', labelKey: '', fb: 'English', emoji: 'A', grad: ['#2c3e50', '#3498db'] },
        { value: 'japanese', labelKey: '', fb: '日本語', emoji: 'あ', grad: ['#c2185b', '#f06292'] },
        { value: 'korean', labelKey: '', fb: '한국어', emoji: '가', grad: ['#1565c0', '#26c6da'] },
        { value: 'french', labelKey: '', fb: 'Français', emoji: 'ç', grad: ['#283593', '#5c6bc0'] },
        { value: 'german', labelKey: '', fb: 'Deutsch', emoji: 'ß', grad: ['#37474f', '#78909f'] },
        { value: 'spanish', labelKey: '', fb: 'Español', emoji: 'ñ', grad: ['#e65100', '#ffb300'] },
        { value: 'portuguese', labelKey: '', fb: 'Português', emoji: 'ã', grad: ['#1b5e20', '#66bb6a'] },
        { value: 'italian', labelKey: '', fb: 'Italiano', emoji: 'è', grad: ['#b71c1c', '#43a047'] },
        { value: 'russian', labelKey: '', fb: 'Русский', emoji: 'Я', grad: ['#880e4f', '#f44336'] },
        { value: 'arabic', labelKey: '', fb: 'العربية', emoji: 'ع', grad: ['#004d40', '#009688'] },
        { value: 'hindi', labelKey: '', fb: 'हिन्दी', emoji: 'ह', grad: ['#ef6c00', '#ffca28'] },
        { value: 'turkish', labelKey: '', fb: 'Türkçe', emoji: 'ğ', grad: ['#c62828', '#ff7043'] },
        { value: 'indonesian', labelKey: '', fb: 'Bahasa', emoji: 'B', grad: ['#d84315', '#ff8a65'] },
        { value: 'thai', labelKey: '', fb: 'ไทย', emoji: 'ท', grad: ['#6a1b9a', '#ba68c8'] },
        { value: 'vietnamese', labelKey: '', fb: 'Tiếng Việt', emoji: 'ệ', grad: ['#b71c1c', '#ef5350'] },
        { value: 'persian', labelKey: '', fb: 'فارسی', emoji: 'ف', grad: ['#0d47a1', '#4fc3f7'] },
        { value: 'polish', labelKey: '', fb: 'Polski', emoji: 'P', grad: ['#ffffff', '#e91e63'] },
        { value: 'romanian', labelKey: '', fb: 'Română', emoji: 'R', grad: ['#1a237e', '#ffca28'] },
        { value: 'ukrainian', labelKey: '', fb: 'Українська', emoji: 'У', grad: ['#0d3b66', '#ffd54f'] },
        { value: 'bulgarian', labelKey: '', fb: 'Български', emoji: 'Б', grad: ['#c62828', '#42a5f5'] },
        { value: 'serbian', labelKey: '', fb: 'Српски', emoji: 'С', grad: ['#1b5e20', '#fdd835'] },
        { value: 'croatian', labelKey: '', fb: 'Hrvatski', emoji: 'H', grad: ['#b71c1c', '#ffffff'] },
        { value: 'czech', labelKey: '', fb: 'Čeština', emoji: 'Č', grad: ['#0d47a1', '#e02c2f'] }
    ];

    var _RW_LANG_BY_VALUE = {};
    _RW_TILE_LANG_META.forEach(function (m) { _RW_LANG_BY_VALUE[m.value] = m; });

    var _RW_DEFAULT_LANG_META = { value: '', labelKey: '', fb: '', emoji: '🌐', grad: ['#37474f', '#90a4ae'] };

    function _rwContinentOf(cc) {
        cc = String(cc || '').toUpperCase();
        return _RW_COUNTRY_TO_CONTINENT[cc] || '';
    }

    // 搜索用：某电台是否属于某大洲（国家码映射，未知国家码按不匹配）
    function _rwContinentMatch(s, continent) {
        var cc = String((s && (s.countrycode || s.country)) || '').toUpperCase();
        if (!cc) return false;
        return _rwContinentOf(cc) === continent;
    }
    window._rwContinentMatch = _rwContinentMatch;

    function _rwCatMeta(value) {
        for (var i = 0; i < _RW_TILE_CAT_META.length; i++) {
            if (_RW_TILE_CAT_META[i].value === value) return _RW_TILE_CAT_META[i];
        }
        return { value: value, labelKey: '', fb: value, emoji: '📡', grad: ['#37474f', '#90a4ae'] };
    }

    function _rwContMeta(value) {
        for (var i = 0; i < _RW_TILE_CONT_META.length; i++) {
            if (_RW_TILE_CONT_META[i].value === value) return _RW_TILE_CONT_META[i];
        }
        return { value: value, labelKey: '', fb: value, emoji: '🌏', grad: ['#37474f', '#90a4ae'] };
    }

    function _rwLangMeta(value) {
        var m = _RW_LANG_BY_VALUE[value];
        if (m) return m;
        return { value: value, labelKey: '', fb: value, emoji: '🌐', grad: ['#37474f', '#90a4ae'] };
    }

    // 磁贴/chip 标签：i18n 命中 labelKey 用 i18n，否则回退 fb（语言磁贴直接用语言名）
    function _rwTileLabel(meta) {
        var _t = function (k, fb) { try { if (typeof window.brT === 'function') return window.brT(k, fb); var s = window.t && window.t(k); if (s && s !== k) return s; } catch (e) {} return fb || k; };
        var labelKey = meta && meta.labelKey;
        if (labelKey && window.t) {
            var translated = _t(labelKey);
            if (translated && translated !== labelKey) return translated;
        }
        return (meta && (meta.fb || meta.value)) || '';
    }

    // ─── 本地统计（库内容变化时缓存注销，见 rw:library-changed） ───
    var _rwCountsCache = null;

    function _rwLocalCounts() {
        if (_rwCountsCache) return _rwCountsCache;
        var all = _localStationList();
        var catSet = {};
        _RW_TILE_CAT_META.forEach(function (m) { catSet[m.value] = true; });
        var cNames = (window.t || function (k) { return k; })('countryNames') || {};
        var contCounts = {};
        var catCounts = {};
        var langCounts = {};
        var countryRows = {};
        all.forEach(function (s) {
            if (!s) return;
            var cc = String(s.countrycode || s.country || '').toUpperCase().trim();
            if (cc && cc !== 'XX' && cc !== '??') {
                var cont = _rwContinentOf(cc);
                if (cont) contCounts[cont] = (contCounts[cont] || 0) + 1;
                var cr = countryRows[cc];
                if (!cr) {
                    cr = { code: cc, name: cNames[cc] || s.country || cc, count: 0 };
                    countryRows[cc] = cr;
                }
                cr.count++;
                if (!cr.name || cr.name === cc) {
                    if (s.country && s.country !== cc) cr.name = s.country;
                }
            }
            // 类型：每条电台只计一次每个匹配的磁贴组
            var tags = String(s.tags || '').toLowerCase().split(/[,;\s]+/).filter(Boolean);
            var usedCat = {};
            tags.forEach(function (t) {
                if (catSet[t] && !usedCat[t]) {
                    usedCat[t] = true;
                    catCounts[t] = (catCounts[t] || 0) + 1;
                }
            });
            // 语言：逗号分隔多语言，每个计一次
            String(s.language || '').toLowerCase().split(/[,;\s]+/).filter(Boolean).forEach(function (l) {
                if (l && l !== 'xx' && l !== '??') langCounts[l] = (langCounts[l] || 0) + 1;
            });
        });
        var langs = Object.keys(langCounts)
            .sort(function (a, b) { return langCounts[b] - langCounts[a]; })
            .slice(0, 24)
            .map(function (l) { return { value: l, label: _rwLangMeta(l).fb || l, total: langCounts[l] }; });
        _rwCountsCache = {
            continents: _RW_TILE_CONT_META
                .map(function (m) { return { value: m.value, total: contCounts[m.value] || 0 }; })
                .filter(function (c) { return c.total > 0; }),
            cats: _RW_TILE_CAT_META
                .map(function (m) { return { value: m.value, total: catCounts[m.value] || 0 }; })
                .filter(function (c) { return c.total > 0; }),
            langs: langs,
            countries: Object.keys(countryRows).map(function (k) { return countryRows[k]; })
                .sort(function (a, b) { return b.count - a.count; })
        };
        return _rwCountsCache;
    }

    // 国家级省州统计：剔除脏值，台数降序（国家名不取译名，chip/钻取两处单独取译名）
    function _rwStateCounts(cc) {
        var target = String(cc || '').toUpperCase();
        var map = {};
        _localStationList().forEach(function (s) {
            if (!s) return;
            var c = String(s.countrycode || s.country || '').toUpperCase().trim();
            if (c !== target) return;
            var st = String(s.state || '').trim();
            var n = st.toLowerCase();
            if (!n || n === 'other' || n === 'others' || n === 'xx' || n === '??' || n === 'none' || n === '无') return;
            map[st] = (map[st] || 0) + 1;
        });
        return Object.keys(map)
            .map(function (k) { return { name: k, count: map[k] }; })
            .sort(function (a, b) { return b.count - a.count; });
    }

    // ─── 共享状态（筛选栏 / 磁贴墙 / 搜索读同一份，修复筛选被静默丢弃的 bug）───
    var _RW_EXPLORE_TILE_STATE = {
        view: 'tiles', continent: '', country: null, countryName: null,
        state: '', type: '', language: ''
    };

    function _rwEmptyTileState() {
        return { view: 'tiles', continent: '', country: null, countryName: null, state: '', type: '', language: '' };
    }

    function _rwPersistedSeg() {
        try {
            var s = localStorage.getItem('rwExploreSeg');
            return (s === 'cat' || s === 'cont' || s === 'lang') ? s : 'cat';
        } catch (e) { return 'cat'; }
    }

    function _rwPersistSeg(seg) {
        try { localStorage.setItem('rwExploreSeg', seg); } catch (e) {}
    }

    function _rwExploreTileHtml() {
        var _t = function (k, fb) { try { if (typeof window.brT === 'function') return window.brT(k, fb); var s = window.t && window.t(k); if (s && s !== k) return s; } catch (e) {} return fb || k; };
        var seg = _rwPersistedSeg();
        var segVis = function (k) { return seg === k ? '' : ' style="display:none"'; };
        var segOns = function (k) { return seg === k ? ' is-on' : ''; };
        return '<div class="explore-browse-card">'
            + '<div class="explore-tiles" id="exploreTiles">'
            + '<div class="explore-seg" id="exploreSeg" role="tablist">'
            + '<button type="button" class="explore-seg-btn' + segOns('cat') + '" role="tab" data-seg="cat" onclick="_rwExploreSegPick(\'cat\')">' + _t('exploreTileCategory', '类型') + '</button>'
            + '<button type="button" class="explore-seg-btn' + segOns('cont') + '" role="tab" data-seg="cont" onclick="_rwExploreSegPick(\'cont\')">' + _t('exploreTileContinent', '地区') + '</button>'
            + '<button type="button" class="explore-seg-btn' + segOns('lang') + '" role="tab" data-seg="lang" onclick="_rwExploreSegPick(\'lang\')">' + _t('exploreTileLang', '语种') + '</button>'
            + '</div>'
            + '<div class="explore-tiles-grid explore-seg-grid" id="exploreTilesCat"' + segVis('cat') + '></div>'
            + '<div class="explore-tiles-grid explore-seg-grid" id="exploreTilesContinent"' + segVis('cont') + '></div>'
            + '<div class="explore-tiles-grid explore-seg-grid" id="exploreTilesLang"' + segVis('lang') + '></div>'
            + '</div>'
            + '<div class="explore-drill" id="exploreDrill" hidden></div>'
            + '</div>';
    }

    function _rwExploreTileBtn(meta, total, onclickAttr, delayMs) {
        var _t = function (k, fb) { try { if (typeof window.brT === 'function') return window.brT(k, fb); var s = window.t && window.t(k); if (s && s !== k) return s; } catch (e) {} return fb || k; };
        var label = _rwTileLabel(meta);
        var badge = total ? total.toLocaleString('en-US') + ' ' + _t('stationUnit', '台') : '';
        return '<button type="button" class="explore-tile" style="--tile-grad: linear-gradient(135deg, ' + (meta.grad ? meta.grad[0] : '#37474f') + ' 0%, ' + (meta.grad ? meta.grad[1] : '#90a4ae') + ' 100%); animation-delay:' + delayMs + 'ms" ' + onclickAttr + '>'
            + '<span class="explore-tile-icon">' + (meta.emoji || '•') + '</span>'
            + '<span class="explore-tile-name">' + _escapeHtml(String(label)) + '</span>'
            + (badge ? '<span class="explore-tile-badge">' + badge + '</span>' : '')
            + '</button>';
    }

    function _rwApplySegVisibility(seg) {
        var map = { cat: 'exploreTilesCat', cont: 'exploreTilesContinent', lang: 'exploreTilesLang' };
        Object.keys(map).forEach(function (k) {
            var el = document.getElementById(map[k]);
            if (el) el.style.display = (k === seg) ? '' : 'none';
        });
        var btns = document.querySelectorAll('#exploreSeg .explore-seg-btn');
        Array.prototype.forEach.call(btns, function (b) {
            b.classList.toggle('is-on', b.getAttribute('data-seg') === seg);
        });
    }

    window._rwExploreSegPick = function (seg) {
        if (seg !== 'cat' && seg !== 'cont' && seg !== 'lang') seg = 'cat';
        _rwPersistSeg(seg);
        if (_RW_EXPLORE_TILE_STATE.view === 'tiles') _rwApplySegVisibility(seg);
    };

    // 填充三段磁贴网格（seg 可见性不重置，保持用户上次选段）
    function _rwRenderTileGrids() {
        var counts = _rwLocalCounts();
        var _t = function (k, fb) { try { if (typeof window.brT === 'function') return window.brT(k, fb); var s = window.t && window.t(k); if (s && s !== k) return s; } catch (e) {} return fb || k; };
        var catEl = document.getElementById('exploreTilesCat');
        if (catEl) {
            catEl.innerHTML = counts.cats.length
                ? counts.cats.map(function (c, i) {
                    var m = _rwCatMeta(c.value);
                    return _rwExploreTileBtn(m, c.total, 'onclick="_rwExploreTileCat(\'' + c.value + '\')"', i * 30);
                }).join('')
                : '<div class="explore-empty">' + _t('exploreNoResults') + '</div>';
        }
        var contEl = document.getElementById('exploreTilesContinent');
        if (contEl) {
            contEl.innerHTML = counts.continents.length
                ? counts.continents.map(function (c, i) {
                    var m = _rwContMeta(c.value);
                    return _rwExploreTileBtn(m, c.total, 'onclick="_rwExploreTileContinent(\'' + c.value + '\')"', i * 30);
                }).join('')
                : '<div class="explore-empty">' + _t('exploreNoResults') + '</div>';
        }
        var langEl = document.getElementById('exploreTilesLang');
        if (langEl) {
            langEl.innerHTML = counts.langs.length
                ? counts.langs.map(function (c, i) {
                    var m = _rwLangMeta(c.value);
                    return _rwExploreTileBtn(m, c.total, 'onclick="_rwExploreTileLang(\'' + c.value + '\')"', i * 30);
                }).join('')
                : '<div class="explore-empty">' + _t('exploreNoResults') + '</div>';
        }
    }

    // ─── 下钻区渲染 ───

    // 大洲 → 国家磁贴层
    function _rwRenderCountriesDrill() {
        var s = _RW_EXPLORE_TILE_STATE;
        var _t = function (k, fb) { try { if (typeof window.brT === 'function') return window.brT(k, fb); var s = window.t && window.t(k); if (s && s !== k) return s; } catch (e) {} return fb || k; };
        var m = _rwContMeta(s.continent);
        var drill = document.getElementById('exploreDrill');
        if (!drill) return;
        drill.hidden = false;
        drill.innerHTML = '<div class="explore-drill-view">'
            + '<div class="explore-drill-head">'
            + '<button type="button" class="explore-chip explore-chip-back" onclick="_rwExploreBackToTiles()">← ' + _t('exploreTileBack', '磁贴') + '</button>'
            + '<span class="explore-drill-title">' + (m.emoji ? m.emoji + ' ' : '') + _escapeHtml(_rwTileLabel(m)) + '</span>'
            + '</div>'
            + '<div class="explore-country-search"><input id="exploreCountryTileSearch" placeholder="' + _escapeHtml(_t('exploreCountrySearchPh', '搜索国家（中/英名）...')) + '" oninput="_rwFilterCountryTiles(this.value)"></div>'
            + '<div class="country-tiles" id="countryTiles"></div>'
            + '</div>';
        _rwRenderCountryTiles('');
    }

    function _rwRenderCountryTiles(filter) {
        var el = document.getElementById('countryTiles');
        if (!el) return;
        var _t = function (k, fb) { try { if (typeof window.brT === 'function') return window.brT(k, fb); var s = window.t && window.t(k); if (s && s !== k) return s; } catch (e) {} return fb || k; };
        var s = _RW_EXPLORE_TILE_STATE;
        var cNames = (window.t ? window.t('countryNames') : {}) || {};
        var f = String(filter || '').trim().toLowerCase();
        var rows = _rwLocalCounts().countries.filter(function (c) {
            return _rwContinentOf(c.code) === s.continent;
        });
        var filtered = rows.filter(function (c) {
            if (!f) return true;
            var raw = String(c.name || '').toLowerCase();
            var code = String(c.code || '').toLowerCase();
            var tr = String(cNames[String(c.code).toUpperCase()] || '').toLowerCase();
            return raw.indexOf(f) >= 0 || code.indexOf(f) >= 0 || tr.indexOf(f) >= 0;
        });
        if (!filtered.length) {
            el.innerHTML = '<div class="explore-empty">' + _t('exploreNoResults') + '</div>';
            return;
        }
        el.innerHTML = filtered.map(function (c) {
            var name = cNames[String(c.code).toUpperCase()] || c.name || c.code;
            var flag = (typeof window.countryToFlag === 'function') ? window.countryToFlag(c.code) : '';
            return '<button type="button" class="country-tile" onclick="_rwExploreCountryPick(\'' + encodeURIComponent(c.code) + '\',\'' + encodeURIComponent(name).replace(/'/g, '%27') + '\')">'
                + '<span class="country-tile-flag">' + flag + '</span>'
                + '<span class="country-tile-name">' + _escapeHtml(name) + '</span>'
                + '<span class="country-tile-count">' + c.count.toLocaleString('en-US') + '</span>'
                + '</button>';
        }).join('');
    }

    window._rwFilterCountryTiles = function (val) {
        if (_RW_EXPLORE_TILE_STATE.view !== 'countries') return;
        _rwRenderCountryTiles(val);
    };

    // 省州层：国家 → 省/州磁贴（首行「全国」；按当前过滤过滤）
    function _rwRenderStatesDrill() {
        var s = _RW_EXPLORE_TILE_STATE;
        var _t = function (k, fb) { try { if (typeof window.brT === 'function') return window.brT(k, fb); var s = window.t && window.t(k); if (s && s !== k) return s; } catch (e) {} return fb || k; };
        var cc = s.country;
        var cname = s.countryName;
        var drill = document.getElementById('exploreDrill');
        if (!drill) return;
        drill.hidden = false;
        drill.innerHTML = '<div class="explore-drill-view">'
            + '<div class="explore-drill-head">'
            + '<button type="button" class="explore-chip explore-chip-back" onclick="_rwExploreBackToCountries()">← ' + _t('exploreTileCountries', '国家') + '</button>'
            + '<span class="explore-drill-title">📍 ' + _escapeHtml(cname || cc) + '</span>'
            + '</div>'
            + '<div class="explore-country-search"><input id="exploreStateTileSearch" placeholder="' + _escapeHtml(_t('exploreStateSearchPh', '搜索省 / 州...')) + '" oninput="_rwFilterStateTiles(this.value)"></div>'
            + '<div class="country-tiles" id="stateTiles"></div>'
            + '</div>';
        _rwRenderStateTiles('');
    }

    function _rwRenderStateTiles(filter) {
        var el = document.getElementById('stateTiles');
        if (!el) return;
        var s = _RW_EXPLORE_TILE_STATE;
        var cc = s.country;
        var _t = function (k, fb) { try { if (typeof window.brT === 'function') return window.brT(k, fb); var s = window.t && window.t(k); if (s && s !== k) return s; } catch (e) {} return fb || k; };
        var sNames = (window.t ? window.t('stateNames') : {}) || {};
        var nameOf = function (st) { return sNames[st] || sNames[String(st).toLowerCase()] || st; };
        var f = String(filter || '').trim().toLowerCase();
        var rows = _rwStateCounts(cc).filter(function (r) {
            if (!f) return true;
            var raw = String(r.name || '').toLowerCase();
            var tr = String(nameOf(r.name)).toLowerCase();
            return raw.indexOf(f) >= 0 || tr.indexOf(f) >= 0;
        });
        var totals = _rwLocalCounts().countries.filter(function (c) { return c.code === cc; });
        var cTotal = totals.length ? totals[0].count : 0;
        var enc = function (v) { return encodeURIComponent(v).replace(/'/g, '%27'); };
        var html = '<button type="button" class="country-tile" onclick="_rwExploreStatePick(\'' + enc(cc) + '\',\'\')">'
            + '<span class="country-tile-name">' + _t('exploreStateNation', '全国') + '</span>'
            + (cTotal ? '<span class="country-tile-count">' + cTotal.toLocaleString('en-US') + '</span>' : '')
            + '</button>';
        if (rows.length) {
            html += rows.map(function (r) {
                return '<button type="button" class="country-tile" onclick="_rwExploreStatePick(\'' + enc(cc) + '\',\'' + enc(r.name) + '\')">'
                    + '<span class="country-tile-name">' + _escapeHtml(nameOf(r.name)) + '</span>'
                    + '<span class="country-tile-count">' + r.count.toLocaleString('en-US') + '</span>'
                    + '</button>';
            }).join('');
        } else {
            html += '<div class="explore-empty">' + _t('exploreNoResults') + '</div>';
        }
        el.innerHTML = html;
    }

    window._rwFilterStateTiles = function (val) {
        if (_RW_EXPLORE_TILE_STATE.view !== 'states') return;
        _rwRenderStateTiles(val);
    };

    // 列表视图顶部 chips（逐级回退 + 可单独摘除）
    function _rwRenderListDrill() {
        var s = _RW_EXPLORE_TILE_STATE;
        var _t = function (k, fb) { try { if (typeof window.brT === 'function') return window.brT(k, fb); var s = window.t && window.t(k); if (s && s !== k) return s; } catch (e) {} return fb || k; };
        var cNames = (window.t ? window.t('countryNames') : {}) || {};
        var sNames = (window.t ? window.t('stateNames') : {}) || {};
        var drill = document.getElementById('exploreDrill');
        if (!drill) return;
        var chips = '';
        var mCat = _rwCatMeta(s.type);
        if (s.type) {
            chips += '<button type="button" class="explore-chip explore-chip-active" onclick="_rwExploreChipClear(\'type\')">'
                + (mCat.emoji ? mCat.emoji + ' ' : '') + _escapeHtml(_rwTileLabel(mCat)) + ' ✕</button>';
        }
        if (s.language) {
            var mlang = _rwLangMeta(s.language);
            chips += '<button type="button" class="explore-chip explore-chip-active" onclick="_rwExploreChipClear(\'lang\')">'
                + (mlang.emoji ? mlang.emoji + ' ' : '') + _escapeHtml(mlang.fb || mlang.value) + ' ✕</button>';
        }
        if (s.country) {
            var disp = cNames[String(s.country).toUpperCase()] || s.countryName || s.country;
            chips += '<button type="button" class="explore-chip explore-chip-active" onclick="_rwExploreChipClear(\'country\')">📍 ' + _escapeHtml(disp) + ' ✕</button>';
        }
        if (s.state) {
            chips += '<button type="button" class="explore-chip explore-chip-active" onclick="_rwExploreChipClear(\'state\')">🏙 '
                + _escapeHtml(sNames[s.state] || sNames[String(s.state).toLowerCase()] || s.state) + ' ✕</button>';
        }
        var backChip;
        if (s.state) {
            backChip = '<button type="button" class="explore-chip explore-chip-back" onclick="_rwExploreBackToStates()">← ' + _t('exploreStateDrillLabel', '省 / 州') + '</button>';
        } else if (s.country) {
            backChip = '<button type="button" class="explore-chip explore-chip-back" onclick="_rwExploreBackToCountries()">← ' + _t('exploreTileCountries', '国家') + '</button>';
        } else {
            backChip = '<button type="button" class="explore-chip explore-chip-back" onclick="_rwExploreBackToTiles()">← ' + _t('exploreTileBack', '磁贴') + '</button>';
        }
        drill.hidden = false;
        drill.innerHTML = '<div class="explore-filterbar">' + backChip + chips + '</div>';
    }

    // ─── 单一应用入口：一次性同步磁贴墙 / 下钻 / chips 与搜索状态 ───
    function _rwApplyTileState() {
        var s = _RW_EXPLORE_TILE_STATE;
        var wall = document.getElementById('exploreTiles');
        var drill = document.getElementById('exploreDrill');
        if (!wall || !drill) return;
        if (s.view === 'countries') {
            wall.style.display = 'none';
            _rwRenderCountriesDrill();
        } else if (s.view === 'states') {
            wall.style.display = 'none';
            _rwRenderStatesDrill();
        } else if (s.view === 'list') {
            wall.style.display = 'none';
            _rwRenderListDrill();
        } else {
            wall.style.display = '';
            drill.hidden = true;
            drill.innerHTML = '';
            _rwApplySegVisibility(_rwPersistedSeg());
        }
        _rwSyncTileFiltersToSearch();
        _renderExploreFilterBarButtons();
    }

    window._rwApplyTileState = _rwApplyTileState;

    // 将磁贴墙筛选状态同步到 _exploreState，让本地搜索能感知
    function _rwSyncTileFiltersToSearch() {
        var s = _RW_EXPLORE_TILE_STATE;
        _exploreState.category = s.type || '';
        _exploreState.language = s.language || '';
        if (s.country) {
            _exploreState.country = s.country;
            _exploreState.countryName = s.countryName || null;
            _exploreState.state = s.state || null;
            _exploreState.continent = '';
        } else if (s.view === 'countries' && s.continent) {
            _exploreState.continent = s.continent;
            _exploreState.country = null;
            _exploreState.countryName = null;
            _exploreState.state = null;
        } else {
            _exploreState.country = null;
            _exploreState.countryName = null;
            _exploreState.state = null;
            _exploreState.continent = '';
        }
        _exploreState.view = s.view;
    }

    window._rwSyncTileFiltersToSearch = _rwSyncTileFiltersToSearch;

    // ─── 用户动作 ───

    window._rwExploreBackToTiles = function () {
        _RW_EXPLORE_TILE_STATE = _rwEmptyTileState();
        var kw = document.getElementById('exploreKeyword');
        if (kw) kw.value = '';
        var results = document.getElementById('exploreResults');
        if (results) results.innerHTML = '';
        _rwApplyTileState();
    };

    window._rwExploreBackToCountries = function () {
        var s = _RW_EXPLORE_TILE_STATE;
        var continent = s.continent
            || _rwContinentOf(s.country || '');
        _RW_EXPLORE_TILE_STATE = {
            view: 'countries', continent: continent, country: null, countryName: null,
            state: '', type: s.type, language: s.language
        };
        _rwApplyTileState();
    };

    window._rwExploreBackToStates = function () {
        var s = _RW_EXPLORE_TILE_STATE;
        s.view = 'states';
        s.state = '';
        _rwApplyTileState();
    };

    window._rwExploreTileCat = function (type) {
        _RW_EXPLORE_TILE_STATE = {
            view: 'list', continent: '', country: null, countryName: null,
            state: '', type: type, language: ''
        };
        _rwApplyTileState();
        if (typeof window._doExploreSearch === 'function') window._doExploreSearch();
    };

    window._rwExploreTileLang = function (lang) {
        _RW_EXPLORE_TILE_STATE = {
            view: 'list', continent: '', country: null, countryName: null,
            state: '', type: '', language: lang
        };
        _rwApplyTileState();
        if (typeof window._doExploreSearch === 'function') window._doExploreSearch();
    };

    window._rwExploreTileContinent = function (cont) {
        _RW_EXPLORE_TILE_STATE = {
            view: 'countries', continent: cont, country: null, countryName: null,
            state: '', type: '', language: ''
        };
        _rwApplyTileState();
    };

    window._rwExploreCountryPick = function (code, name) {
        var cc = decodeURIComponent(code);
        var cname = decodeURIComponent(name);
        var states = _rwStateCounts(cc);
        var _prev = _RW_EXPLORE_TILE_STATE;
        _RW_EXPLORE_TILE_STATE = {
            view: states.length >= 3 ? 'states' : 'list',
            continent: _rwContinentOf(cc), country: cc, countryName: cname,
            state: '', type: _prev.type || '', language: _prev.language || ''
        };
        _rwApplyTileState();
        if (_RW_EXPLORE_TILE_STATE.view === 'list' && typeof window._doExploreSearch === 'function') {
            window._doExploreSearch();
        }
    };

    window._rwExploreStatePick = function (code, stateName) {
        var cc = decodeURIComponent(code);
        var sn = stateName ? decodeURIComponent(stateName) : '';
        var s = _RW_EXPLORE_TILE_STATE;
        s.continent = _rwContinentOf(cc);
        s.country = cc;
        s.countryName = s.countryName || cc;
        s.state = sn;
        // 保留筛选栏已选的类型/语种（合并筛选语义）
        s.view = 'list';
        _rwApplyTileState();
        if (typeof window._doExploreSearch === 'function') window._doExploreSearch();
    };

    window._rwExploreChipClear = function (which) {
        var s = _RW_EXPLORE_TILE_STATE;
        if (which === 'type') s.type = '';
        else if (which === 'lang') s.language = '';
        else if (which === 'country') { s.country = null; s.countryName = null; s.continent = ''; s.state = ''; }
        else if (which === 'state') s.state = '';
        // 全清则回磁贴墙；否则停留列表（可保持类型/语种筛选）
        s.view = (s.country || s.state || s.type || s.language) ? 'list' : 'tiles';
        _rwApplyTileState();
        if (typeof window._doExploreSearch === 'function') window._doExploreSearch();
    };

    // 筛选栏读写共用同一状态源（country 用「国家下钻」入口需求区别处理：
    //   下钻区进国家列表（多筛选组合），筛选栏国家只置国家，保留类型/语种）
    function _rwFilterBarActive(key) {
        var s = _RW_EXPLORE_TILE_STATE;
        if (key === 'country') return s.country || '';
        if (key === 'language') return s.language || '';
        if (key === 'type') return s.type || '';
        return '';
    }

    window._rwFilterBarActive = _rwFilterBarActive;

    // ─── 页面渲染后的异步刷新入口 ───
    function _renderExploreTileWallLocal() {
        _ensureLocalRowsLoaded().then(function () {
            _rwRenderTileGrids();
            _applyExploreFilterOptions();
            var v = _RW_EXPLORE_TILE_STATE.view;
            if (v === 'countries') _rwRenderCountriesDrill();
            else if (v === 'states') _rwRenderStatesDrill();
        });
    }

    // 库内容变化（导入/清空）→ 失效缓存并刷新磁贴墙与筛选项
    if (typeof document !== 'undefined' && !window._rwExploreChangedBound) {
        window._rwExploreChangedBound = true;
        document.addEventListener('rw:library-changed', function () {
            _rwCountsCache = null;
            _exploreFilterLocalRows = [];
            var wall = document.getElementById('exploreTiles');
            if (!wall) return;
            _ensureLocalRowsLoaded().then(function () {
                _rwRenderTileGrids();
                _applyExploreFilterOptions();
                var v = _RW_EXPLORE_TILE_STATE.view;
                if (v === 'countries') _rwRenderCountriesDrill();
                else if (v === 'states') _rwRenderStatesDrill();
            });
        });
    }
