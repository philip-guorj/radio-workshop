/**
 * RadioWorkshop · 本地 SQLite 库（原生端）—— schema 与寰宇听风 radiobreeze.stations 同构
 *
 * 说明：
 *  - 主表 stations 的列名/类型对齐 Postgres `radiobreeze.stations`（核心可播放/可检索/可展示字段）。
 *  - 服务端 AI 分析列（loudness_* / audio_probe_* / audio_energy 等 / fastest_exit_*）与 embedding 外键列
 *    是寰宇听风**服务端**分析产物，用户导入数据里没有，故默认不建；需要时按下方注释补。
 *  - Postgres `tsvector search_vector` + `gin_trgm(name)` 在 SQLite 无对应 → 用 FTS5 虚拟表兜底全文检索。
 *  - `CHECK(url_resolved NOT NULL AND <> '')` 对齐 Postgres 约束 stations_url_resolved_nn。
 *  - 纯字符串常量，浏览器/原生通用，无依赖。
 */
(function (global) {
  'use strict';

  // SQLite 类型映射：uuid→TEXT, tsvector→(FTS5 替代), jsonb/json→TEXT,
  //                 timestamp→TEXT, real→REAL, int/smallint→INTEGER, bool→INTEGER(0/1), varchar/text→TEXT
  var DDL = [
    // ── 主表（同构核心列）──
    "CREATE TABLE IF NOT EXISTS stations (" +
      "id INTEGER PRIMARY KEY AUTOINCREMENT," +
      "station_uuid TEXT NOT NULL," +
      "name TEXT NOT NULL," +
      "url TEXT," +
      "url_resolved TEXT NOT NULL CHECK (url_resolved <> '')," +
      "homepage TEXT," +
      "favicon TEXT," +
      "country TEXT," +
      "countrycode TEXT," +
      "state TEXT," +
      "language TEXT," +
      "languagecodes TEXT," +
      "content_type TEXT," +
      "tags TEXT," +
      "codec TEXT," +
      "bitrate INTEGER DEFAULT 0," +
      "hls INTEGER DEFAULT 0," +
      "delay_ms INTEGER DEFAULT 0," +
      "stream_type TEXT," +
      "is_active INTEGER DEFAULT 1," +
      "timezone TEXT DEFAULT ''," +
      "quality_score REAL DEFAULT 0," +
      "audio_ok INTEGER," +
      "audio_verified_at TEXT," +
      "lastcheckok INTEGER DEFAULT 0," +
      "lastchecktime TEXT," +
      "created_at TEXT DEFAULT (datetime('now'))," +
      "updated_at TEXT DEFAULT (datetime('now'))," +
      // ── 自定义列（电台工坊：数据来源 + 时间戳，供现有 UI 消费）──
      "source TEXT DEFAULT 'manual'," +
      "updated_at_ms INTEGER DEFAULT 0" +
      ")"
    // 服务端分析列（按需追加，与 Postgres 对齐）：
    // "loudness_db REAL, loudness_measured_at TEXT, gain_db REAL, geo_lat REAL, geo_long REAL,"
    // "audio_type TEXT, audio_energy REAL, audio_pitch REAL, audio_speech_ratio REAL, audio_tempo REAL,"
    // "audio_analyzed_at TEXT, audio_flux REAL, audio_content_stats TEXT, audio_analysis_count INTEGER DEFAULT 0,"
    // "audio_speech_rate REAL, audio_fail_reason TEXT, audio_rms REAL, audio_probe_loudness_db REAL,"
    // "audio_probe_at TEXT, loudness_sample_count INTEGER DEFAULT 0, fastest_exit INTEGER DEFAULT 0, ai_hint TEXT,"
  ];

  // 核心 btree 索引（对齐 Postgres idx_stations_*，去掉 gin_trgm/tsvector）
  var INDEXES = [
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_stations_uuid ON stations (station_uuid)",
    "CREATE INDEX IF NOT EXISTS idx_stations_countrycode ON stations (countrycode)",
    "CREATE INDEX IF NOT EXISTS idx_stations_language ON stations (language)",
    "CREATE INDEX IF NOT EXISTS idx_stations_content_type ON stations (content_type)",
    "CREATE INDEX IF NOT EXISTS idx_stations_stream_type ON stations (stream_type)",
    "CREATE INDEX IF NOT EXISTS idx_stations_country ON stations (country)",
    "CREATE INDEX IF NOT EXISTS idx_stations_quality ON stations (quality_score DESC)",
    "CREATE INDEX IF NOT EXISTS idx_stations_lastcheckok ON stations (lastcheckok)",
    "CREATE INDEX IF NOT EXISTS idx_stations_source ON stations (source)",
    // FTS5 全文检索（替代 Postgres tsvector + gin_trgm）
    "CREATE VIRTUAL TABLE IF NOT EXISTS stations_fts USING fts5 (name, tags, country, language, url)",
    // FTS 触发器：主表增删改时同步
    "CREATE TRIGGER IF NOT EXISTS trg_fts_ins AFTER INSERT ON stations BEGIN INSERT INTO stations_fts(rowid, name, tags, country, language, url) VALUES (new.id, new.name, new.tags, new.country, new.language, new.url_resolved); END",
    "CREATE TRIGGER IF NOT EXISTS trg_fts_del AFTER DELETE ON stations BEGIN DELETE FROM stations_fts WHERE rowid = old.id; END",
    "CREATE TRIGGER IF NOT EXISTS trg_fts_upd AFTER UPDATE OF name, tags, country, language ON stations BEGIN UPDATE stations_fts SET name=new.name, tags=new.tags, country=new.country, language=new.language, url=new.url_resolved WHERE rowid=new.id; END",
  ];

  // 主表列（读时显式 SELECT，顺序固定）
  var COLS = [
    'id', 'station_uuid', 'name', 'url', 'url_resolved', 'homepage', 'favicon',
    'country', 'countrycode', 'state', 'language', 'languagecodes', 'content_type',
    'tags', 'codec', 'bitrate', 'hls', 'delay_ms', 'stream_type', 'is_active',
    'timezone', 'quality_score', 'audio_ok', 'audio_verified_at', 'lastcheckok',
    'lastchecktime', 'created_at', 'updated_at', 'source', 'updated_at_ms',
  ];

  global.RW_SQLITE_DDL = { DDL: DDL, INDEXES: INDEXES, COLS: COLS };
})(window);
