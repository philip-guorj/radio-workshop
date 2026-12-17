    // ============ 探索搜索 ============

    var _exploreResultsData = null;

    function _renderExploreChunk(resultsEl) {
        var data = _exploreResultsData;
        if (!data || !data.stations || data.stations.length === 0) return;

        var start = data.offset;
        var end = Math.min(start + data.pageSize, data.stations.length);
        var chunk = data.stations.slice(start, end);
        if (chunk.length === 0) return;

        var _t = function (k, fb) { try { if (typeof window.brT === 'function') return window.brT(k, fb); var s = window.t && window.t(k); if (s && s !== k) return s; } catch (e) {} return fb || k; };
        var grid = resultsEl.querySelector('.category-grid');
        if (!grid) return;

        chunk.forEach(function(st) {
            var name = _escapeHtml(st.display_name || st.name || st.station_name || '电台');
            var fav = (typeof window.safeFaviconUrl === 'function') ? window.safeFaviconUrl(st.favicon) : (st.favicon || 'app-icon.png');
            var delayMs = st.delay_ms || 0;
            var delayCls = delayClass(delayMs);
            var flag = countryToFlag(st.countrycode || '');
            var sid = st.id || st.station_uuid || '';
            var url = resolveStreamUrl(st) || '';
            var isFav = isFavorite({url: st.url, url_resolved: st.url_resolved});
            var _qHtml = (window.qualityTagHtml ? window.qualityTagHtml(st) : '');
            // 播放热度：与首页方卡同一套 clickcount → 火焰档位 + 格式化点击量；无数据不渲染
            var _clicks = st.clickcount || st.cl || 0;
            var _heatHtml = (_clicks > 0 && typeof window.heatLevel === 'function' && typeof window.formatClicks === 'function')
                ? '<span class="station-card-heat" title="' + _t('clicks', '点击量') + ': ' + _clicks + '">' + window.heatLevel(_clicks) + window.formatClicks(_clicks) + '</span>'
                : '';
            grid.innerHTML += '<div class="category-card' + (isFav ? ' favorited' : '') + '" data-url="' + url + '" data-station-id="' + sid + '" data-station="' + _stationDataAttr(st) + '" data-favicon="' + (st.favicon || '') + '" data-delay-ms="' + delayMs + '" data-countrycode="' + (st.countrycode || '') + '" onclick="window.playStationByEl(this);event.stopPropagation();">'
                + window._faviconImgTag(st.favicon, 'category-card-icon', '', '', st)
                + '<div class="category-card-name" title="' + name + '">' + name + '</div>'
                // 延迟圆点：搜索/探索结果与其它方卡统一（meta 行作挂载点，圆点绝对定位到左下角）
                + '<div class="category-card-meta">'
                + '<span class="category-card-dot ' + delayCls + '" title="' + (window.t ? window.t('delay') : '延迟') + ': ' + (delayMs > 0 ? delayMs + 'ms' : '--') + '">' + (isFav ? '★' : '●') + '</span>'
                // 1449：音质短标（探索/搜索结果卡；无编码也无码率的台不显示）
                + (_qHtml || '')
                // 播放热度：🔥 档位 + 点击量（clickcount 无数据时不渲染）
                + _heatHtml
                + '</div>'
                + '</div>';
        });
        if (typeof window._bindCategoryItemEvents === 'function') {
            window._bindCategoryItemEvents(grid);
        }

        data.offset = end;

        // 管理"加载更多"按钮
        // two sources of "more": 本地还没渲染完（hasLocal），或服务端还有下一页（canRemote）
        var oldBtn = resultsEl.querySelector('.explore-load-more');
        var hasLocal = end < data.stations.length;
        if (hasLocal) {
            var remaining = data.stations.length - end;
            var _canMore = !!(window.Entitlement && window.Entitlement.canLoadMore());
            var _moreLabel = (window.brT
                ? window.brT('catLoadMoreCount', '加载更多 ({0} 台)').replace('{0}', remaining)
                : '加载更多 (' + remaining + ' 台)');
            // 非会员：「加载更多」直接展示 VIP 🔒 锁定标识
            var _moreText = _canMore ? _moreLabel : ('VIP 🔒 ' + _moreLabel);
            var _lockedCls = _canMore ? '' : ' vip-locked';
            if (oldBtn) {
                oldBtn.textContent = _moreText;
                oldBtn.className = 'explore-load-more paged-load-more' + _lockedCls;
            } else {
                var btn = document.createElement('button');
                btn.className = 'explore-load-more paged-load-more' + _lockedCls;
                btn.textContent = _moreText;
                // 点击时重新读状态，避免按钮被复用后闭包里的 hasLocal/canRemote 过期
                btn.onclick = function() {
                    if (!window.Entitlement || !window.Entitlement.canLoadMore()) {
                        if (window.Entitlement) window.Entitlement.showVipPrompt('查看更多电台');
                        return;
                    }
                    _renderExploreChunk(resultsEl);
                };
                resultsEl.appendChild(btn);
            }
        } else if (oldBtn) {
            oldBtn.remove();
        }
    }

    /** 电台工坊：无 AI 搜索 —— 恒隐藏所有 AI 入口，搜索按钮保持纯文字 */
    window._syncExploreAiLock = function() {
        var opt = document.getElementById('exploreAiOpt');
        if (opt) opt.hidden = true;
        var sbtn = document.getElementById('exploreSearchBtn');
        if (sbtn) sbtn.textContent = (window.t ? window.t('exploreSearch') : '搜索');
        var btn = document.getElementById('exploreAiBtn');
        if (btn) btn.style.display = 'none';
        var lock = document.getElementById('exploreAiLock');
        if (lock) lock.textContent = '';
    };

    /**
     * 简单搜索：关键词 + 筛选条件（全库 /explore），所有用户可用。
     * 固定 100 条上限，每次显示 24 条，点「显示更多」继续拉取。
     * 非会员：「加载更多」加 VIP 🔒；会员：可翻完这 100 条。
     */
    /**
     * 本地电台库搜索（电台工坊本地库形态）：
     * 直接在 window.stations（用户导入/本地库）上按 名字/标签/国家/语言/域名 过滤，
     * 不走 /explore 云桩（本地库下恒空）。无关键词且无筛选时提示先输入。
     */
    window._doExploreSearch = function() {
        var resultsEl = document.getElementById('exploreResults');
        if (!resultsEl) return;
        var keyword = document.getElementById('exploreKeyword');
        var kw = keyword ? keyword.value.trim() : '';
        // 同步磁贴墙筛选到搜索状态（本地库形态：大洲通过国家码映射）
        if (typeof window._rwSyncTileFiltersToSearch === 'function') window._rwSyncTileFiltersToSearch();
        var hasFilter = !!(_exploreState.continent || _exploreState.country || _exploreState.state
            || _exploreState.category || _exploreState.language);
        // 本地库搜索：允许“只筛选、不输入关键词”；此时结果区展示筛选后的全部电台
        resultsEl.innerHTML = '';
        _exploreState.keyword = kw;
        _exploreLocalSearch(kw, hasFilter, resultsEl, true);
    };

    /** 本地库搜索实现：过滤 window.stations，渲染到结果区（复用 _exploreResultsData 分页渲染）。 */
    function _exploreLocalSearch(kw, hasFilter, resultsEl, allowFilterOnly) {
        var _t = function (k, fb) { try { if (typeof window.brT === 'function') return window.brT(k, fb); var s = window.t && window.t(k); if (s && s !== k) return s; } catch (e) {} return fb || k; };
        var all = (typeof _localStationList === 'function') ? _localStationList() : (Array.isArray(window.stations) ? window.stations : []) || [];
        var q = String(kw || '').toLowerCase();
        var filtered = all.filter(function(s) {
            if (!s) return false;
            // 实测离线的台不显示（与主列表口径一致；未测过的台不受影响）
            if (window.RWLatency && typeof window.RWLatency.isOffline === 'function'
                && window.RWLatency.isOffline(s)) return false;
            // 有磁贴筛选态时按筛选（category 对应 tags，language/country/continent 对应字段）
            if (hasFilter) {
                if (_exploreState.category) {
                    var tags = String(s.tags || '').toLowerCase();
                    if (tags.indexOf(_exploreState.category) === -1) return false;
                }
                if (_exploreState.language && (String(s.language || '').toLowerCase().indexOf(_exploreState.language) === -1)) return false;
                if (_exploreState.country && String(s.countrycode || s.country || '').toUpperCase() !== String(_exploreState.country).toUpperCase()) return false;
                if (_exploreState.state) {
                    var sSt = String(s.state || '').trim().toLowerCase();
                    if (sSt !== String(_exploreState.state).trim().toLowerCase()) return false;
                }
                if (_exploreState.continent) {
                    if (typeof window._rwContinentMatch === 'function' && !window._rwContinentMatch(s, _exploreState.continent)) return false;
                }
            }
            if (!q) return true;
            var hay = [s.name, s.display_name, s.station_name, s.tags, s.language, s.country, s.url, s.url_resolved]
                .map(function(x) { return String(x || '').toLowerCase(); }).join(' ');
            return hay.indexOf(q) !== -1;
        });
        if (!filtered.length) {
            var msg;
            if (q) {
                msg = _t('exploreNoResults', '未找到相关电台');
            } else if (hasFilter && allowFilterOnly) {
                msg = _t('exploreFilterNoMatch', '当前筛选条件下无匹配电台');
            } else {
                msg = '本地电台库暂无电台，请先在「我的 → 导入清单」导入';
            }
            resultsEl.innerHTML = '<div class="explore-empty">' + msg + '</div>';
            return;
        }
        var header = (hasFilter && allowFilterOnly && !q)
            ? _t('exploreResultFilter', '共 {0} 台符合条件').replace('{0}', filtered.length)
            : _t('exploreResultCount', '共 {0} 个结果').replace('{0}', filtered.length);
        _exploreResultsData = { stations: filtered, offset: 0, pageSize: 12, keyword: kw };
        resultsEl.innerHTML = '<div class="explore-result-header">' + header + '</div>'
            + '<div class="category-grid"></div>';
        _renderExploreChunk(resultsEl);
    }

    /**
     * 分类页「查看更多」→ 跳转搜索页并自动带筛选条件搜索
     * @param {string} tileType - 'language' | 'category' | 'continent' | 'region'
     * @param {string|object} tileValue - 磁贴值，如 'chinese' / 'news' / 'asia'；
     *        tileType='region' 时传 { country, countryName, state }
     */
    window.goExploreWithFilter = function(tileType, tileValue) {
        // 保存筛选参数（_renderExplorePage 会清空 _exploreState，需在 setTimeout 中重新设置）
        var _pendingFilter = { type: tileType, value: tileValue };

        // 切换到搜索（探索）页（会触发 _renderExplorePage 清空 _exploreState）
        if (typeof window.switchPage === 'function') {
            window.switchPage('explore');
        } else if (typeof window.renderExplorePage === 'function') {
            window.renderExplorePage();
        }

        // 渲染完成后重新设置筛选条件、同步视图并自动搜索
        setTimeout(function() {
            var s = (typeof _RW_EXPLORE_TILE_STATE !== 'undefined') ? _RW_EXPLORE_TILE_STATE : null;
            if (!s) return;
            s.type = ''; s.language = ''; s.country = null; s.countryName = null; s.state = ''; s.continent = '';
            if (_pendingFilter.type === 'language') {
                s.language = _pendingFilter.value;
                s.view = 'list';
            } else if (_pendingFilter.type === 'category') {
                s.type = _pendingFilter.value;
                s.view = 'list';
            } else if (_pendingFilter.type === 'continent') {
                // 大洲磁贴 → 国家下钻视图（两级下钻，不再直搜全洲）
                s.continent = _pendingFilter.value;
                s.view = 'countries';
            } else if (_pendingFilter.type === 'region') {
                var rv = _pendingFilter.value || {};
                s.country = rv.country || null;
                s.countryName = rv.countryName || rv.country || null;
                s.state = rv.state || '';
                s.continent = s.country ? (typeof _rwContinentOf === 'function' ? _rwContinentOf(s.country) : '') : '';
                s.view = 'list';
            } else {
                return;
            }
            if (typeof window._rwSyncTileFiltersToSearch === 'function') window._rwSyncTileFiltersToSearch();
            if (typeof window._rwApplyTileState === 'function') window._rwApplyTileState();
            if (_pendingFilter.type === 'continent') return; // 大洲：停留国家下钻，不搜
            if (typeof window._doExploreSearch === 'function') window._doExploreSearch();
        }, 60);
    };


    /**
     * 构建电台卡片（网格布局）
     */
    function _buildStationCard(station, idx, prefix) {
        var name = _escapeHtml(station.display_name || station.name || '电台');
        var flag = countryToFlag(station.countrycode || '');
        var delayMs = station.delay_ms || 0;
        var delayCls = delayClass(delayMs);
        // 与 renderStationItemHTML 对齐：favicon 需先过 isValidFavicon 校验，无效时直接使用默认图标，
        // 避免收藏缓存中的无效 favicon（如 'null'/失效链接）发起无效请求后才回退
        var faviconOk = station.favicon && (typeof window.isValidFavicon !== 'function' || window.isValidFavicon(station.favicon));
        var fav = faviconOk ? ((typeof window.safeFaviconUrl === 'function') ? window.safeFaviconUrl(station.favicon) : station.favicon) : '';
        var url = resolveStreamUrl(station) || '';
        // 收藏页（prefix==='fav'）的卡片本身就来自 favorites 数组，必为已收藏 → 直接显示 ★，
        // 彻底规避任何匹配失败（url/url_resolved 不一致、缺 url/uuid、纯名字脏数据等）导致收藏页反而丢星。
        // 其它栏目（分类/推荐/搜索）才按 url/url_resolved 真实判定收藏态。
        var isFav = (prefix === 'fav') ? true : isFavorite({url: station.url, url_resolved: station.url_resolved});
        // 播放态判定改用权威的 playingStationRef()（与 setCardPlayState / 推荐页同源），
        // 不再只比对 window.stations[currentStationIndex]——否则「从分类/API 收藏、不在 stations(240) 内」
        // 的电台经 playStationByUrl 播放后，收藏页点击触发的整页重绘(_renderFavoritesPage)会把 .playing 擦掉，
        // 导致收藏页正在播放的卡片失去主题色环（其它 .station-card 页面同理）。
        var _brPlaying = (typeof window.playingStationRef === 'function') ? window.playingStationRef() : null;
        var isPlaying = !!(_brPlaying && url && (_brPlaying.url_resolved === url || _brPlaying.url === url));
        var cardCls = 'station-card' + (isFav ? ' favorited' : '') + (isPlaying ? ' playing' : '');
        var sid = station.id || station.station_uuid || station.station_id || '';
        // 收藏卡补回 station-item-fav-{idx} id（favorites 数组下标），供 updateStationHighlight / cache-system 定位
        var cardId = (prefix === 'fav') ? ' id="station-item-fav-' + idx + '"' : '';

        return '<button type="button" class="' + cardCls + '"' + cardId + ' data-url="' + url + '" data-station-id="' + sid
            + '" data-station="' + _stationDataAttr(station) + '" data-favicon="' + (station.favicon || '') + '" data-delay-ms="' + delayMs + '" data-countrycode="' + (station.countrycode || '') + '">'
            + window._faviconImgTag(faviconOk ? station.favicon : '', 'station-card-icon', '', '', station)
            // P2（2026-11-07）卡片简化：四段时间条/国旗/延迟圆点仅收藏页保留（prefix==='fav'，11-06 用户指定语义）；
            // 其它列表只留 图标+台名+播放态，专家数据由长按详情气泡（_showStationDetailTip）兜底。
            + (prefix === 'fav' ? _buildTimeSegmentBar(station) : '')
            + '<div class="station-card-name" title="' + name + '">' + name + '</div>'
            + '<div class="station-card-meta">'
            + (prefix === 'fav' ? (flag ? '<span class="station-card-flag">' + flag + '</span>' : '') : '')
            // 延迟圆点：普卡 ● / 收藏卡 ★，颜色=全站延迟分位；未测延迟落灰
            + '<span class="station-card-dot ' + delayCls + '" title="' + (window.t ? window.t('delay') : '延迟') + ': ' + (delayMs > 0 ? delayMs + 'ms' : '--') + '">' + (isFav ? '★' : '●') + '</span>'
            // 1449：音质短标（收藏卡与其它网格统一，无数据不显示）
            + (window.qualityTagHtml ? window.qualityTagHtml(station) : '')
            // 方案A（对齐 BR 卡片内容）：热度🔥/点击量（clickcount 现成，heatLevel/formatClicks 由 station-renderer.js 全局提供，无数据不显示）
            + ((typeof heatLevel === 'function' && typeof formatClicks === 'function' && station.clickcount) ? '<span class="station-card-heat" title="' + (window.t ? window.t('clicks') : '点击量') + ': ' + (station.clickcount || 0) + '">' + heatLevel(station.clickcount) + formatClicks(station.clickcount) + '</span>' : '')
            // 方案A（对齐 BR 卡片内容）：语言🌐（station.language 现成，无数据不显示）
            + (station.language ? '<span class="station-card-lang" title="' + (window.t ? window.t('language') : '语言') + '">' + '\u{1F310} ' + _escapeHtml(station.language) + '</span>' : '')
            + '</div>'
            + '<span class="card-ring" aria-hidden="true"></span>'
            + '</button>';
    }

    /**
     * 绑定分类项目点击事件
     */
    function _bindCategoryItemEvents(container) {
        function _findStationIndex(url) {
            if (!url) return -1;
            for (var i = 0; i < (window.stations || []).length; i++) {
                var s = window.stations[i];
                if (s && (s.url_resolved === url || s.url === url)) return i;
            }
            return -1;
        }

        container.querySelectorAll('.category-card, .station-card, .recommend-card').forEach(function(btn) {
            // === a11y：div 卡片键盘可达（P2-②：搜索结果/探索列表行为 div+onclick，原先无法 Tab 聚焦） ===
            // 原生 <button>（首页 recommend-card）自带 Enter/Space 支持，跳过避免双重触发
            if (btn.tagName !== "BUTTON" && !btn.hasAttribute("tabindex")) {
                btn.setAttribute("tabindex", "0");
                btn.setAttribute("role", "button");
                btn.addEventListener("keydown", function(e) {
                    if (e.key === "Enter" || e.key === " " || e.key === "Spacebar") {
                        e.preventDefault(); // 阻止 Space 滚动页面
                        btn.click();
                    }
                });
            }
            // === 单击：播放 ===
            // 统一走 playStationByEl：卡片内嵌 data-station 完整 JSON 时与收藏路径同源还原，
            // 保证不在 stations(240) 内的站播放后仍持有完整字段（图标/语言/延迟等）
            btn.addEventListener('click', function() {
                if (typeof window.playStationByEl === 'function') {
                    window.playStationByEl(btn);
                } else {
                    // 兜底：纯 data-* 属性路径（老版本）
                    var url = btn.getAttribute('data-url');
                    var idx = _findStationIndex(url);
                    if (idx >= 0 && typeof window.playStation === 'function') {
                        window.playStation(idx);
                    } else if (typeof window.playStationByUrl === 'function') {
                        var nameEl = btn.querySelector('.category-card-name, .station-card-name, .recommend-card-name, .search-result-name');
                        var name = nameEl ? nameEl.textContent : '';
                        var favicon = btn.getAttribute('data-favicon') || '';
                        var stationId = btn.getAttribute('data-station-id') || '';
                        var _dms = parseInt(btn.getAttribute('data-delay-ms')) || 0;
                        var _cc = btn.getAttribute('data-countrycode') || '';
                        window.playStationByUrl(url, name, favicon, stationId,
                            (_dms > 0 || _cc) ? { delay_ms: _dms, countrycode: _cc } : null);
                    }
                }
                // 播放列表按栏目(板块)替换的逻辑已下沉到 playStationByEl → _applyColumnFromEl（统一覆盖推荐/分类/发现等所有卡片）
            });
        });
    }

