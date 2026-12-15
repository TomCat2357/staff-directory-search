/**
 * propDefaults.gs
 * スクリプトプロパティの既定値の書き込み。doGet（画面を開いたとき）に、キーが無い項目だけを既定値で作る。
 * 既にキーがある項目（空の値も含む）は書き換えない。管理者が「プロジェクトの設定」で、どの項目を変えられるかを一覧できるようにするため。
 *
 *   上限と選択肢（limits.gs）       コードの既定値（例: ADB_SEARCH_MAX_ROWS = "50"）
 *   名簿の絞り込み                  "^[st]"（ADB_ROSTER_EMAIL_FILTER。searchEngine.gs）
 *   シートの参照・アイコン          "none"（ADB_SHARED_SHEET_URL・ADB_SHARED_SHEET_NAME・ADB_ICON_URL。"none" は未設定と同じ）
 *   リセットキーと使用済みの記録    "{}"（ADB_SEARCH_RESET_KEYS・ADB_SEARCH_RESET_USED。searchReset.gs）
 */

var ADB_PROP_NONE = "none";

/** 値が "none"（大文字・小文字・前後の空白を問わない）か。"none" は未設定と同じに扱う。 */
function AdbPropIsNone_(v) {
  return v !== null && v !== undefined && /^none$/i.test(String(v).trim());
}

/** 書き込む既定値 { 名前: 文字列 }。 */
function AdbScriptPropDefaults_() {
  var D = ADB_LIMIT_DEFAULTS;
  var out = {};
  out[ADB_PROP_SHEET_URL] = ADB_PROP_NONE;
  out[ADB_PROP_SHEET_TAB] = ADB_PROP_NONE;
  out[ADB_PROP_ICON_URL] = ADB_PROP_NONE;
  out[ADB_PROP_ROSTER_EMAIL_FILTER] = ADB_ROSTER_EMAIL_FILTER_DEFAULT;
  out[ADB_PROP_SEARCH_MAX_ROWS] = String(D.maxRows);
  out[ADB_PROP_SEARCH_WINDOW_MAX_PEOPLE] = String(D.windowMaxPeople);
  out[ADB_PROP_SEARCH_WINDOW_MAX_CALLS] = String(D.windowMaxCalls);
  out[ADB_PROP_SEARCH_DAY_MAX_PEOPLE] = String(D.dayMaxPeople);
  out[ADB_PROP_SEARCH_WEEK_MAX_PEOPLE] = String(D.weekMaxPeople);
  out[ADB_PROP_SEARCH_MONTH_MAX_PEOPLE] = String(D.monthMaxPeople);
  out[ADB_PROP_PAGE_SIZE_OPTIONS] = D.pageSizeOptions.join(",");
  out[ADB_PROP_DEFAULT_PAGE_SIZE] = String(D.defaultPageSize);
  out[ADB_PROP_SEARCH_DELAY_MAX_MS] = String(D.searchDelayMaxMs);
  out[ADB_PROP_SEARCH_DELAY_DEFAULT_MS] = String(D.searchDelayDefaultMs);
  out[ADB_PROP_SEARCH_RESET_KEYS] = "{}";
  out[ADB_PROP_SEARCH_RESET_USED] = "{}";
  return out;
}

/**
 * 読み出し済みのスクリプトプロパティ props（getProperties の結果）に無いキーだけを既定値で書く。書いた名前の配列を返す。
 * 何も足りなければ書き込まない（ふだんの doGet では書き込みは起きない）。書けなくても例外にしない（画面は出す）。
 */
function AdbEnsureScriptPropDefaults_(props) {
  if (!props) return [];
  var defaults = AdbScriptPropDefaults_();
  var missing = [];
  for (var name in defaults) if (!Object.prototype.hasOwnProperty.call(props, name)) missing.push(name);
  if (!missing.length) return [];
  var written = [];
  try {
    var sp = PropertiesService.getScriptProperties();
    for (var i = 0; i < missing.length; i++) {
      sp.setProperty(missing[i], defaults[missing[i]]);
      written.push(missing[i]);
    }
  } catch (err) { /* 書けなくても画面は出す */ }
  return written;
}
