/**
 * RadioWorkshop · 本地 SQLite 库（原生端）
 *
 * 字段结构全面对齐上游项目 radiobreeze.stations / radio-browser.info：
 *  - 标准电台字段（stationuuid / changeuuid / votes / clickcount / 各时间戳 / geo_* 等）全量建列
 *  - 上游项目服务端分析产物列（loudness_* / audio_* / ai_hint 等）一并建列，
 *    保证上游项目导出的电台包可「原样」转入，不丢任何字段
 *  - 电台工坊自有列（source / import_file / updated_at_ms 等）保留
 *
 * 关键：MIGRATIONS 用于老版本数据库升级。init() 先查 PRAGMA table_info，
 * 只对缺失列执行 ALTER TABLE，因此重复启动安全、不会覆盖已有数据。
 *
 * 类型映射：uuid/varchar/text→TEXT，timestamp→TEXT，jsonb/json→TEXT，
 *           real/double→REAL，int/bool→INTEGER，tsvector→FTS5 虚拟表。
 */
(function (global) {
  'use strict';

  // [列名, SQLite类型, DEFAULT字面量(null=无), 仅建表时的额外约束]
  // DEFAULT 用字面量，迁移 ADD COLUMN 时同样可用（老行自动获得默认值）。
  var FIELDS = [
    // ── 主键 / 工坊自有 ──
    ['id',                       'INTEGER', null,    'PRIMARY KEY AUTOINCREMENT'],
    ['station_uuid',             'TEXT',    null,    'NOT NULL'],
    ['source',                   'TEXT',    "'manual'", ''],
    ['import_file',              'TEXT',    "''",    ''],
    ['updated_at_ms',            'INTEGER', '0',     ''],
    ['created_at',               'TEXT',    "(datetime('now'))", ''],
    ['updated_at',               'TEXT',    "(datetime('now'))", ''],

    // ── 电台核心（radio-browser.info 标准）──
    ['stationuuid',              'TEXT',    "''",    ''],
    ['changeuuid',               'TEXT',    "''",    ''],
    ['serveruuid',               'TEXT',    "''",    ''],
    ['name',                     'TEXT',    null,    'NOT NULL'],
    ['url',                      'TEXT',    "''",    ''],
    ['url_resolved',             'TEXT',    null,    "NOT NULL CHECK (url_resolved <> '')"],
    ['homepage',                 'TEXT',    "''",    ''],
    ['favicon',                  'TEXT',    "''",    ''],
    ['tags',                     'TEXT',    "''",    ''],
    ['country',                  'TEXT',    "''",    ''],
    ['countrycode',              'TEXT',    "''",    ''],
    ['iso_3166_2',               'TEXT',    "''",    ''],
    ['state',                    'TEXT',    "''",    ''],
    ['language',                 'TEXT',    "''",    ''],
    ['languagecodes',            'TEXT',    "''",    ''],
    ['codec',                    'TEXT',    "''",    ''],
    ['bitrate',                  'INTEGER', '0',     ''],
    ['hls',                      'INTEGER', '0',     ''],
    ['votes',                    'INTEGER', '0',     ''],
    ['lastchangetime',           'TEXT',    "''",    ''],
    ['lastchangetime_iso8601',   'TEXT',    "''",    ''],
    ['lastcheckok',              'INTEGER', '0',     ''],
    ['lastcheckoktime',          'TEXT',    "''",    ''],
    ['lastcheckoktime_iso8601',  'TEXT',    "''",    ''],
    ['lastchecktime',            'TEXT',    "''",    ''],
    ['lastchecktime_iso8601',    'TEXT',    "''",    ''],
    ['lastlocalchecktime',       'TEXT',    "''",    ''],
    ['lastlocalchecktime_iso8601','TEXT',   "''",    ''],
    ['clickcount',               'INTEGER', '0',     ''],
    ['clicktimestamp',           'TEXT',    "''",    ''],
    ['clicktimestamp_iso8601',   'TEXT',    "''",    ''],
    ['clicktrend',               'INTEGER', '0',     ''],
    ['geo_distance',             'REAL',    '0',     ''],
    ['geo_lat',                  'REAL',    '0',     ''],
    ['geo_long',                 'REAL',    '0',     ''],
    ['has_extended_info',        'INTEGER', '0',     ''],
    ['ssl_error',                'INTEGER', '0',     ''],

    // ── 上游项目服务端分析产物（完整转存，导入时原样保留）──
    ['loudness_db',              'REAL',    '0',     ''],
    ['loudness_measured_at',     'TEXT',    "''",    ''],
    ['gain_db',                  'REAL',    '0',     ''],
    ['audio_type',               'TEXT',    "''",    ''],
    ['audio_energy',             'REAL',    '0',     ''],
    ['audio_pitch',              'REAL',    '0',     ''],
    ['audio_speech_ratio',       'REAL',    '0',     ''],
    ['audio_tempo',              'REAL',    '0',     ''],
    ['audio_analyzed_at',        'TEXT',    "''",    ''],
    ['audio_flux',               'REAL',    '0',     ''],
    ['audio_content_stats',      'TEXT',    "''",    ''],
    ['audio_analysis_count',     'INTEGER', '0',     ''],
    ['audio_speech_rate',        'REAL',    '0',     ''],
    ['audio_fail_reason',        'TEXT',    "''",    ''],
    ['audio_rms',                'REAL',    '0',     ''],
    ['audio_probe_loudness_db',  'REAL',    '0',     ''],
    ['audio_probe_at',           'TEXT',    "''",    ''],
    ['loudness_sample_count',    'INTEGER', '0',     ''],
    ['fastest_exit',             'INTEGER', '0',     ''],
    ['ai_hint',                  'TEXT',    "''",    ''],

    // ── 工坊播放/展示字段 ──
    ['content_type',             'TEXT',    "''",    ''],
    ['stream_type',              'TEXT',    "''",    ''],
    ['is_active',                'INTEGER', '1',     ''],
    ['timezone',                 'TEXT',    "''",    ''],
    ['quality_score',            'REAL',    '0',     ''],
    ['audio_ok',                 'INTEGER', '0',     ''],
    ['audio_verified_at',        'TEXT',    "''",    ''],
    ['delay_ms',                 'INTEGER', '0',     ''],
  ];

  function colSQL(f, withExtra) {
    var s = f[0] + ' ' + f[1];
    if (f[2] !== null) s += ' DEFAULT ' + f[2];
    if (withExtra && f[3]) s += ' ' + f[3];
    return s;
  }

  var DDL = [
    'CREATE TABLE IF NOT EXISTS stations (\n  ' + FIELDS.map(function (f) { return colSQL(f, true); }).join(',\n  ') + '\n)',
  ];

  // 老库升级用：仅 ADD COLUMN，不带 NOT NULL / CHECK / PRIMARY KEY
  var MIGRATIONS = FIELDS.filter(function (f) { return f[0] !== 'id'; }).map(function (f) {
    return { name: f[0], sql: 'ALTER TABLE stations ADD COLUMN ' + colSQL(f, false) };
  });

  var INDEXES = [
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_stations_uuid ON stations (station_uuid)',
    'CREATE INDEX IF NOT EXISTS idx_stations_countrycode ON stations (countrycode)',
    'CREATE INDEX IF NOT EXISTS idx_stations_language ON stations (language)',
    'CREATE INDEX IF NOT EXISTS idx_stations_content_type ON stations (content_type)',
    'CREATE INDEX IF NOT EXISTS idx_stations_stream_type ON stations (stream_type)',
    'CREATE INDEX IF NOT EXISTS idx_stations_country ON stations (country)',
    'CREATE INDEX IF NOT EXISTS idx_stations_quality ON stations (quality_score DESC)',
    'CREATE INDEX IF NOT EXISTS idx_stations_lastcheckok ON stations (lastcheckok)',
    'CREATE INDEX IF NOT EXISTS idx_stations_source ON stations (source)',
    // 说明：FTS5 虚拟表 + 3 个 TRIGGER 已移除。
    // CapacitorSQLite 的 execute({statements}) 按分号切分多语句提交，
    // 触发器体内的 ';'（BEGIN ... ; END）会被切断，导致 "incomplete input"，
    // 全新安装时整段建库脚本失败（表现为导入/计数全部报错）。
    // 业务层搜索走 SQL LIKE（见 rw-local-db.js 的 keyword 过滤），未使用 stations_fts。
  ];

  var COLS = FIELDS.map(function (f) { return f[0]; });

  global.RW_SQLITE_DDL = { DDL: DDL, INDEXES: INDEXES, MIGRATIONS: MIGRATIONS, COLS: COLS, FIELDS: FIELDS };
})(window);
