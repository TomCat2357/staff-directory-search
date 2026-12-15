/**
 * sharedSheet.gs
 * 指定スプレッドシートの名簿の読み取り（利用者ごとの権限＝閲覧で読む）。読んだ名簿はスクリプトキャッシュに分けて覚え（rosterCache.gs）、
 * 検索はサーバーで行う（searchApi.gs）。名簿そのものをブラウザへ返す RPC は無い。
 *
 * このウェブアプリは指定スプレッドシートを読むだけで、書き出し・定期更新・通知などの管理者の仕事は持たない
 * （それらは指定スプレッドシートに貼り付けたスクリプト sheet/Code.gs が行う。管理者 = そのスプレッドシートの編集者）。
 *
 * スクリプトプロパティ（GAS の「プロジェクトの設定」で手で設定する）:
 *   ADB_SHARED_SHEET_URL   指定スプレッドシートの URL（必須。"none" は未設定と同じ）
 *   ADB_SHARED_SHEET_NAME  名簿シートの名前（普通は不要。空・"none" なら 1 枚目のシート）
 *   キーが無ければ doGet が "none" で作る（propDefaults.gs）
 *
 * 更新日時と自動更新の頻度は、名簿シートの 1 行目から読む（sheetFormat.gs）。doGet で毎回スプレッドシートを開かないよう、
 * スクリプトキャッシュに最大 6 時間（ADB_SHEET_META_CACHE_SEC）だけ覚える（どちらも機微でない値。URL やシート名は入れない）。
 */

var ADB_PROP_SHEET_URL = "ADB_SHARED_SHEET_URL";
var ADB_PROP_SHEET_TAB = "ADB_SHARED_SHEET_NAME";
var ADB_SHEET_META_CACHE_SEC = 21600; // 6 時間（CacheService の上限）
var ADB_SHEET_META_CACHE_PREFIX = "adb.sheetMeta.v1|";

function AdbScriptProp_(name) {
  var v = PropertiesService.getScriptProperties().getProperty(name);
  return v === null || v === undefined || AdbPropIsNone_(v) ? "" : String(v);
}

/** 読み出し済みのスクリプトプロパティ（getProperties の結果）から、指定スプレッドシートの設定 { url, tab } を作る。 */
function AdbSheetConfigFromProps_(props) {
  var p = props || {};
  var text = function(v) { return v === null || v === undefined || AdbPropIsNone_(v) ? "" : String(v).trim(); }; // "none" は未設定
  return { url: text(p[ADB_PROP_SHEET_URL]), tab: text(p[ADB_PROP_SHEET_TAB]), emailFilter: AdbRosterEmailFilterResolve_(p[ADB_PROP_ROSTER_EMAIL_FILTER]) };
}

/** 指定スプレッドシートの設定 { url, tab }（スクリプトプロパティの読み出しは 1 回）。 */
function AdbSheetConfig_() {
  return AdbSheetConfigFromProps_(PropertiesService.getScriptProperties().getProperties());
}

function AdbSheetNotConfiguredError_() {
  return AdbError_("SHEET_NOT_CONFIGURED", "指定スプレッドシートの URL が未設定です");
}

function AdbSheetEmptyError_() {
  return AdbError_("SHEET_EMPTY", "指定スプレッドシートにデータがありません（まだ書き出されていない可能性があります）");
}

// doGet の中で開いたスプレッドシート（doGet の間だけ {}、それ以外は null）。起動情報とお知らせ（notice.gs）の両方を読むときに 2 回開かないため。
var AdbOpenedSpreadsheets_ = null;

/** URL のスプレッドシートを開く（doGet の中では 1 回だけ開く）。開けなければ例外。 */
function AdbOpenSpreadsheetByUrl_(url) {
  if (!AdbOpenedSpreadsheets_) return SpreadsheetApp.openByUrl(url);
  if (!AdbOpenedSpreadsheets_.hasOwnProperty(url)) AdbOpenedSpreadsheets_[url] = SpreadsheetApp.openByUrl(url);
  return AdbOpenedSpreadsheets_[url];
}

/**
 * 名簿シートを探す。シート名の指定（スクリプトプロパティ）があればその名前だけ。
 * 指定が無ければ、「お知らせ」シート（notice.gs）以外の 1 枚目のシートを使う。無ければ null。
 */
function AdbFindRosterSheet_(ss, tab) {
  if (tab) return ss.getSheetByName(tab);
  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    if (sheets[i].getName() !== ADB_NOTICE_SHEET_NAME) return sheets[i];
  }
  return null;
}

/**
 * 指定スプレッドシートの名簿シートを開く。URL が未設定なら SHEET_NOT_CONFIGURED、開けなければ SHEET_UNREADABLE、
 * 名簿シートが無ければ SHEET_EMPTY（シート名は出さない）。
 */
function AdbOpenSharedSheet_(cfg) {
  if (!cfg.url) throw AdbSheetNotConfiguredError_();
  var ss;
  try {
    ss = AdbOpenSpreadsheetByUrl_(cfg.url);
  } catch (e) {
    throw AdbError_("SHEET_UNREADABLE", "指定スプレッドシートを開けません（閲覧権限を確認してください）");
  }
  var sheet = AdbFindRosterSheet_(ss, cfg.tab);
  if (!sheet) throw AdbError_("SHEET_EMPTY", "指定スプレッドシートに名簿のシートがありません（まだ書き出されていない可能性があります）");
  return sheet;
}

// ---------------------------------------------------------------- 更新日時・自動更新の頻度（名簿シートの 1 行目）

function AdbSheetMetaCacheKey_(cfg) {
  return (ADB_SHEET_META_CACHE_PREFIX + cfg.tab + "|" + cfg.url).substring(0, 240);
}

/** キャッシュ済みの { updatedAt, schedule }。無い・壊れている・キャッシュが使えないときは null。 */
function AdbCachedSheetMetaOrNull_(cfg) {
  try {
    var raw = CacheService.getScriptCache().get(AdbSheetMetaCacheKey_(cfg));
    var meta = raw ? JSON.parse(raw) : null;
    return meta && typeof meta.updatedAt === "string" ? meta : null;
  } catch (e) { return null; }
}

function AdbPutSheetMetaCache_(cfg, meta) {
  try {
    CacheService.getScriptCache().put(AdbSheetMetaCacheKey_(cfg), JSON.stringify({ updatedAt: meta.updatedAt, schedule: meta.schedule }), ADB_SHEET_META_CACHE_SEC);
  } catch (e) { /* 覚えられなくても動く */ }
}

/** 名簿シートを開いて 1 行目から { updatedAt, schedule } を読み、キャッシュに覚える。読めなければ例外。 */
function AdbReadSheetMeta_(cfg) {
  var sheet = AdbOpenSharedSheet_(cfg);
  var meta = { updatedAt: "", schedule: null };
  if (sheet.getLastRow() >= 1) {
    meta = AdbSheetMetaFromTopRow_(sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getValues()[0]);
  }
  AdbPutSheetMetaCache_(cfg, meta);
  return meta;
}

/**
 * 画面に渡す起動情報 { sheetConfigured, sheetUpdatedAt }。URL 自体は渡さない。
 * 更新日時はキャッシュにあればそれを使い、無いときだけスプレッドシートを開く。読めないときは ""（取得時にその理由が出る）。
 */
function AdbBootInfoFromConfig_(cfg) {
  if (!cfg.url) return { sheetConfigured: false, sheetUpdatedAt: "" };
  var meta = AdbCachedSheetMetaOrNull_(cfg);
  if (!meta) {
    try { meta = AdbReadSheetMeta_(cfg); } catch (e) { meta = null; }
  }
  return { sheetConfigured: true, sheetUpdatedAt: meta ? meta.updatedAt : "" };
}

/** doGet 用。スクリプトプロパティを読み出し済みの値（getProperties の結果）から作る。失敗は null。 */
function AdbBootInfoFromPropsOrNull_(props) {
  try { return AdbBootInfoFromConfig_(AdbSheetConfigFromProps_(props)); } catch (e) { return null; }
}

/**
 * 公開API: 指定スプレッドシートの今の情報（キャッシュを使わず読み直す。手動更新・設定画面で使う）。
 * { ok, sheetConfigured, sheetUpdatedAt, schedule }。schedule は { frequency: none|yearly|twice|monthly, hour: 0〜23 }、分からなければ null
 * （スプレッドシートを読めない・まだ書き出されていない・自動更新の記載が無い）。読めないことはエラーにしない（取得時にその理由が出る）。
 */
function adbGetSharedSheetInfo() {
  return AdbSafeCall_(function() {
    var cfg = AdbSheetConfig_();
    if (!cfg.url) return { ok: true, sheetConfigured: false, sheetUpdatedAt: "", schedule: null };
    var meta;
    try { meta = AdbReadSheetMeta_(cfg); } catch (e) { meta = { updatedAt: "", schedule: null }; }
    return { ok: true, sheetConfigured: true, sheetUpdatedAt: meta.updatedAt, schedule: meta.schedule };
  });
}

// ---------------------------------------------------------------- 名簿の読み取り

/**
 * 指定スプレッドシートの名簿を全データ行ぶん読む（1 回の getValues）。利用者の権限で読む。ブラウザへは返さない（rosterCache.gs が検索用に整えて覚える）。
 * @return {{ rows: Object[], meta: { updatedAt: string, schedule: Object|null }, fetchedDate: string }}
 *   rows はシートの行（AdbDecodeStaffRow_ の形。全セル空の行は除く）。
 */
function AdbReadAllSheetRows_(cfg) {
  var sheet = AdbOpenSharedSheet_(cfg);
  var lastRow = sheet.getLastRow();
  if (lastRow < 3) throw AdbSheetEmptyError_();
  var cols = Math.max(sheet.getLastColumn(), 1);
  var parsed = AdbParseSheetHeader_(sheet.getRange(1, 1, 2, cols).getValues());
  AdbPutSheetMetaCache_(cfg, parsed.meta);
  var values = sheet.getRange(3, 1, lastRow - 2, cols).getValues();
  var rows = [];
  for (var i = 0; i < values.length; i++) {
    var row = AdbDecodeStaffRow_(values[i], parsed.index, 3 + i);
    if (row) rows.push(row);
  }
  return { rows: rows, meta: parsed.meta, fetchedDate: parsed.fetchedDate };
}
