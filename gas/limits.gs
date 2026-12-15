/**
 * limits.gs
 * 検索の上限（1 回の人数・窓ごとの人数と回数・1 日・1 週・1 か月の人数）と、画面の設定の選択肢（1 ページの表示件数・検索の遅延）。
 *
 * 既定値はこのファイルに埋め込み、スクリプトプロパティ（GAS の「プロジェクトの設定」で手で設定する）で上書きできる。
 * 未設定・空・不正な値（整数でない・範囲外など）のときは、その項目だけ既定値を使う（エラーにはしない）。
 *
 *   名前                           既定          範囲
 *   ADB_SEARCH_MAX_ROWS            50            1 以上     1 回の検索で返す人数（上限なし）
 *   ADB_SEARCH_WINDOW_MAX_PEOPLE   500           1 以上・inf 窓（名簿キャッシュの有効な間）に表示できる人数（メールアドレスのハッシュで重複なし。上限なし）
 *   ADB_SEARCH_WINDOW_MAX_CALLS    300           1〜100000・inf 窓の間の検索回数
 *   ADB_SEARCH_DAY_MAX_PEOPLE      500           1〜1000000・inf 1 日（日本時間の 0 時区切り）に表示できる人数の累計
 *   ADB_SEARCH_WEEK_MAX_PEOPLE     2000          1〜1000000・inf 1 週（日本時間の月曜 0 時区切り）に表示できる人数の累計
 *   ADB_SEARCH_MONTH_MAX_PEOPLE    2000          1〜1000000・inf 1 か月（暦の月）に表示できる人数の累計
 *   ADB_PAGE_SIZE_OPTIONS          10,15,20,50   1 ページの表示件数の選択肢（カンマ・空白区切りの整数。1 以上、10 個まで）
 *   ADB_DEFAULT_PAGE_SIZE          50            1 ページの表示件数の既定（選択肢のどれか）
 *   ADB_SEARCH_DELAY_MAX_MS        5000          0〜60000   検索の遅延（ミリ秒）として入力できる最大
 *   ADB_SEARCH_DELAY_DEFAULT_MS    800           0〜最大    検索の遅延の既定
 *
 * 窓ごとの人数・回数と、1 日・1 週・1 か月の人数は "inf"（大文字・小文字は問わない。全角も可）で無制限にできる（Infinity として持つ）。
 * 1 回の人数・窓ごとの人数には上限を設けない（9 桁まで）。窓の中で返した人の印（8 文字）は UserProperties に 1,000 人ずつ分けて覚える。
 * UserProperties は全体で 500KB までなので、1 つの窓で覚えられるのはおよそ 5 万人まで（超えると記録できず検索がエラーになる）。
 * 選択肢のうち 1 回の検索で返る人数より多いものは、1 回の人数と同じ値にする（そのうえで同じ値は 1 つにまとめる）。
 * 表示件数の既定も、1 回の人数より多ければ 1 回の人数にする。それでも選択肢に無ければ、既定の 50 が選択肢にあればそれを、無ければ選択肢の最大を使う。
 * 検索の遅延の既定が最大を超えるときは、最大を既定にする。
 */

var ADB_LIMIT_DEFAULTS = {
  maxRows: 50,
  windowMaxPeople: 500,
  windowMaxCalls: 300,
  dayMaxPeople: 500,
  weekMaxPeople: 2000,
  monthMaxPeople: 2000,
  pageSizeOptions: [10, 15, 20, 50],
  defaultPageSize: 50,
  searchDelayMaxMs: 5000,
  searchDelayDefaultMs: 800
};

var ADB_PROP_SEARCH_MAX_ROWS = "ADB_SEARCH_MAX_ROWS";
var ADB_PROP_SEARCH_WINDOW_MAX_PEOPLE = "ADB_SEARCH_WINDOW_MAX_PEOPLE";
var ADB_PROP_SEARCH_WINDOW_MAX_CALLS = "ADB_SEARCH_WINDOW_MAX_CALLS";
var ADB_PROP_SEARCH_DAY_MAX_PEOPLE = "ADB_SEARCH_DAY_MAX_PEOPLE";
var ADB_PROP_SEARCH_WEEK_MAX_PEOPLE = "ADB_SEARCH_WEEK_MAX_PEOPLE";
var ADB_PROP_SEARCH_MONTH_MAX_PEOPLE = "ADB_SEARCH_MONTH_MAX_PEOPLE";
var ADB_PROP_PAGE_SIZE_OPTIONS = "ADB_PAGE_SIZE_OPTIONS";
var ADB_PROP_DEFAULT_PAGE_SIZE = "ADB_DEFAULT_PAGE_SIZE";
var ADB_PROP_SEARCH_DELAY_MAX_MS = "ADB_SEARCH_DELAY_MAX_MS";
var ADB_PROP_SEARCH_DELAY_DEFAULT_MS = "ADB_SEARCH_DELAY_DEFAULT_MS";
var ADB_PAGE_SIZE_OPTIONS_MAX_COUNT = 10;
var ADB_LIMIT_NO_MAX = 999999999; // 上限を設けない項目（AdbLimitInt_ が読める 9 桁まで）

/** 値（文字列・数値）を整数として読む。全角数字・前後の空白は可。min〜max の整数でなければ null。 */
function AdbLimitInt_(raw, min, max) {
  if (raw === null || raw === undefined) return null;
  var s = String(raw).trim().replace(/[０-９]/g, function(c) { return String.fromCharCode(c.charCodeAt(0) - 0xfee0); });
  if (!/^\d{1,9}$/.test(s)) return null;
  var n = Number(s);
  return n >= min && n <= max ? n : null;
}

/** AdbLimitInt_ に加え、"inf"（大文字・小文字・全角を問わない。前後の空白は可）なら Infinity（無制限）。 */
function AdbLimitIntOrInf_(raw, min, max) {
  if (raw !== null && raw !== undefined && /^inf$/i.test(String(raw).normalize("NFKC").trim())) return Infinity;
  return AdbLimitInt_(raw, min, max);
}

/** 選択肢のリスト（"10,15,20,50" など）を読む。1 つでも整数でないもの・範囲外のものがあれば null。重複は除き、昇順に並べる。 */
function AdbLimitIntList_(raw, min, max) {
  if (raw === null || raw === undefined) return null;
  var s = String(raw).replace(/[，、　]/g, ",").trim();
  if (!s) return null;
  var parts = s.split(/[\s,]+/).filter(function(p) { return p !== ""; });
  var out = [];
  for (var i = 0; i < parts.length; i++) {
    var n = AdbLimitInt_(parts[i], min, max);
    if (n === null) return null;
    if (out.indexOf(n) < 0) out.push(n);
  }
  if (!out.length || out.length > ADB_PAGE_SIZE_OPTIONS_MAX_COUNT) return null;
  return out.sort(function(a, b) { return a - b; });
}

/** 読み出し済みのスクリプトプロパティ（getProperties の結果）から上限と選択肢を作る。props が無ければ既定値。 */
function AdbLimitsFromProps_(props) {
  var p = props || {};
  var D = ADB_LIMIT_DEFAULTS;
  var pick = function(v, d) { return v === null ? d : v; };
  var maxRows = pick(AdbLimitInt_(p[ADB_PROP_SEARCH_MAX_ROWS], 1, ADB_LIMIT_NO_MAX), D.maxRows);

  // 1 回の人数より多い値は 1 回の人数にそろえ、同じ値は 1 つにまとめて昇順に並べる。
  var capToRows = function(list) {
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var n = Math.min(list[i], maxRows);
      if (out.indexOf(n) < 0) out.push(n);
    }
    return out.sort(function(a, b) { return a - b; });
  };
  var options = capToRows(AdbLimitIntList_(p[ADB_PROP_PAGE_SIZE_OPTIONS], 1, ADB_LIMIT_NO_MAX) || D.pageSizeOptions);
  var defaultPageSize = AdbLimitInt_(p[ADB_PROP_DEFAULT_PAGE_SIZE], 1, ADB_LIMIT_NO_MAX);
  if (defaultPageSize !== null) defaultPageSize = Math.min(defaultPageSize, maxRows);
  if (defaultPageSize === null || options.indexOf(defaultPageSize) < 0) {
    defaultPageSize = options.indexOf(D.defaultPageSize) >= 0 ? D.defaultPageSize : options[options.length - 1];
  }

  var delayMax = pick(AdbLimitInt_(p[ADB_PROP_SEARCH_DELAY_MAX_MS], 0, 60000), D.searchDelayMaxMs);
  var delayDefault = pick(AdbLimitInt_(p[ADB_PROP_SEARCH_DELAY_DEFAULT_MS], 0, 60000), D.searchDelayDefaultMs);
  if (delayDefault > delayMax) delayDefault = delayMax;

  return {
    maxRows: maxRows,
    windowMaxPeople: pick(AdbLimitIntOrInf_(p[ADB_PROP_SEARCH_WINDOW_MAX_PEOPLE], 1, ADB_LIMIT_NO_MAX), D.windowMaxPeople),
    windowMaxCalls: pick(AdbLimitIntOrInf_(p[ADB_PROP_SEARCH_WINDOW_MAX_CALLS], 1, 100000), D.windowMaxCalls),
    dayMaxPeople: pick(AdbLimitIntOrInf_(p[ADB_PROP_SEARCH_DAY_MAX_PEOPLE], 1, 1000000), D.dayMaxPeople),
    weekMaxPeople: pick(AdbLimitIntOrInf_(p[ADB_PROP_SEARCH_WEEK_MAX_PEOPLE], 1, 1000000), D.weekMaxPeople),
    monthMaxPeople: pick(AdbLimitIntOrInf_(p[ADB_PROP_SEARCH_MONTH_MAX_PEOPLE], 1, 1000000), D.monthMaxPeople),
    pageSizeOptions: options,
    defaultPageSize: defaultPageSize,
    searchDelayMaxMs: delayMax,
    searchDelayDefaultMs: delayDefault
  };
}

/** 画面へ渡す分（doGet が window.__ADB_LIMITS__ として差し込む）。窓・日・週・月の上限は渡さない（残りと同じく画面には出さない）。 */
function AdbClientLimits_(limits) {
  return {
    maxRows: limits.maxRows,
    pageSizeOptions: limits.pageSizeOptions.slice(),
    defaultPageSize: limits.defaultPageSize,
    searchDelayMaxMs: limits.searchDelayMaxMs,
    searchDelayDefaultMs: limits.searchDelayDefaultMs
  };
}
