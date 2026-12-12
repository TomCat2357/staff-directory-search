/**
 * notice.gs
 * 起動時のお知らせ（管理者が指定スプレッドシートの「お知らせ」シートに書き、ウェブアプリが起動時に 1 回出す）。
 *
 * 書く側は指定スプレッドシートに貼り付けるスクリプト（sheet/Code.gs。メニュー「お知らせの編集…」がシートを作る）。
 * シートの形式（A 列の見出しを探して B 列の値を使う。行の順番は問わない）:
 *   タイトル | お知らせのタイトル（空なら「お知らせ」）
 *   本文     | お知らせの本文（改行可。空ならお知らせなし）
 *   掲載開始 | 空ならすぐ。yyyy-MM-dd または yyyy-MM-dd HH:mm（日本時間）
 *   掲載終了 | 空なら無期限。日付だけならその日の終わりまで
 *
 * お知らせの ID = タイトルと本文から作るハッシュ。利用者が「今後表示しない」を選ぶと、その ID を UserProperties に保存し、
 * 同じ ID のお知らせは出さない。タイトルか本文が変われば ID が変わるので、もう一度出る（掲載期間だけを変えても ID は変わらない）。
 *
 * doGet で毎回スプレッドシートを開かないよう、読んだ内容をスクリプトキャッシュに ADB_NOTICE_CACHE_SEC 秒だけ覚える
 * （お知らせが無いことも覚える）。管理者が書き換えてから利用者の画面に出るまで、最長でこの時間だけ遅れる。
 */

var ADB_NOTICE_SHEET_NAME = "お知らせ";
var ADB_NOTICE_DISMISSED_PROPERTY = "addressDB.noticeDismissed.v1";
var ADB_NOTICE_CACHE_SEC = 600; // 10 分
var ADB_NOTICE_CACHE_PREFIX = "adb.notice.v1|";
var ADB_NOTICE_TITLE_MAX = 200;
var ADB_NOTICE_BODY_MAX = 10000;
var ADB_NOTICE_DEFAULT_TITLE = "お知らせ";
var ADB_NOTICE_LABELS = { title: "タイトル", body: "本文", start: "掲載開始", end: "掲載終了" };
var ADB_NOTICE_ID_RE = /^[0-9a-f]{32}$/;

function AdbNoticeText_(v, max) {
  var s = AdbCellText_(v).replace(/\r\n?/g, "\n").trim();
  return s.length > max ? s.substring(0, max) + "…" : s;
}

/**
 * 掲載開始・終了のセルを ms（UTC）にする。空なら null。読めなければ NaN。
 * 日付だけ（時刻なし・日付セルで 0:00）の掲載終了は、その日の終わり（翌日 0:00）にする。
 */
function AdbNoticeTimeMs_(v, isEnd) {
  var dayMs = 24 * 60 * 60 * 1000;
  if (Object.prototype.toString.call(v) === "[object Date]") {
    var ms = v.getTime();
    if (isNaN(ms)) return NaN;
    var dateOnly = Utilities.formatDate(v, ADB_TZ, ADB_SHEET_DATETIME_FORMAT).slice(-8) === "00:00:00";
    return isEnd && dateOnly ? ms + dayMs : ms;
  }
  var text = AdbCellText_(v).trim();
  if (!text) return null;
  var m = /^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(text);
  if (!m) return NaN;
  var pad = function(n) { return ("0" + n).slice(-2); };
  var iso = m[1] + "-" + pad(m[2]) + "-" + pad(m[3]) + "T" + pad(m[4] || "0") + ":" + (m[5] || "00") + ":" + (m[6] || "00") + "+09:00";
  var parsed = Date.parse(iso);
  if (isNaN(parsed)) return NaN;
  return isEnd && m[4] === undefined ? parsed + dayMs : parsed;
}

function AdbNoticeId_(title, body) {
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify([title, body]), Utilities.Charset.UTF_8);
  return digest.slice(0, 16).map(function(b) { var h = (b < 0 ? b + 256 : b).toString(16); return h.length === 1 ? "0" + h : h; }).join("");
}

/**
 * 「お知らせ」シートの値（getValues の結果）からお知らせを作る。
 * 本文が空なら null。掲載期間が読めないときは出さない（null）。
 * @return {Object|null} { id, title, body, startMs, endMs }（startMs / endMs は無ければ null）
 */
function AdbNoticeFromValues_(values) {
  var found = {};
  (values || []).forEach(function(row) {
    var label = AdbCellText_(row && row[0]).trim();
    Object.keys(ADB_NOTICE_LABELS).forEach(function(key) {
      if (label === ADB_NOTICE_LABELS[key] && !found.hasOwnProperty(key)) found[key] = row.length > 1 ? row[1] : "";
    });
  });
  var body = AdbNoticeText_(found.body, ADB_NOTICE_BODY_MAX);
  if (!body) return null;
  var title = AdbNoticeText_(found.title, ADB_NOTICE_TITLE_MAX).replace(/\n+/g, " ") || ADB_NOTICE_DEFAULT_TITLE;
  var startMs = AdbNoticeTimeMs_(found.start, false);
  var endMs = AdbNoticeTimeMs_(found.end, true);
  if ((startMs !== null && isNaN(startMs)) || (endMs !== null && isNaN(endMs))) return null;
  return { id: AdbNoticeId_(title, body), title: title, body: body, startMs: startMs, endMs: endMs };
}

/** 指定スプレッドシートの「お知らせ」シートを読む。シートが無ければ null。開けなければ例外。 */
function AdbReadNoticeFromSheet_(cfg) {
  var ss = AdbOpenSpreadsheetByUrl_(cfg.url);
  var sheet = ss.getSheetByName(ADB_NOTICE_SHEET_NAME);
  if (!sheet) return null;
  var rows = sheet.getLastRow();
  if (rows < 1) return null;
  return AdbNoticeFromValues_(sheet.getRange(1, 1, Math.min(rows, 50), 2).getValues());
}

function AdbNoticeCacheKey_(cfg) {
  return (ADB_NOTICE_CACHE_PREFIX + cfg.url).substring(0, 240);
}

/** お知らせ（キャッシュにあればそれ）。無ければ null。読めないときも null（キャッシュには入れない）。 */
function AdbCurrentNotice_(cfg) {
  if (!cfg.url) return null;
  var key = AdbNoticeCacheKey_(cfg);
  try {
    var raw = CacheService.getScriptCache().get(key);
    if (raw) return JSON.parse(raw).notice || null;
  } catch (e) { /* 読み直す */ }
  var notice;
  try { notice = AdbReadNoticeFromSheet_(cfg); } catch (e2) { return null; }
  try { CacheService.getScriptCache().put(key, JSON.stringify({ notice: notice }), ADB_NOTICE_CACHE_SEC); } catch (e3) { /* 覚えられなくても動く */ }
  return notice;
}

/** 画面に渡す形にする。掲載期間の外・この利用者が「今後表示しない」にした ID なら null。 */
function AdbNoticeForUser_(notice, dismissedId, nowMs) {
  if (!notice) return null;
  if (notice.startMs !== null && nowMs < notice.startMs) return null;
  if (notice.endMs !== null && nowMs >= notice.endMs) return null;
  if (dismissedId && dismissedId === notice.id) return null;
  return { id: notice.id, title: notice.title, body: notice.body };
}

/** doGet 用。読み出し済みのスクリプトプロパティ・UserProperties の値から。失敗は null（お知らせを出さないだけ）。 */
function AdbNoticeFromPropsOrNull_(scriptProps, dismissedRaw) {
  try {
    return AdbNoticeForUser_(AdbCurrentNotice_(AdbSheetConfigFromProps_(scriptProps)), typeof dismissedRaw === "string" ? dismissedRaw : "", Date.now());
  } catch (e) { return null; }
}

/**
 * google.script.run 用: このお知らせを今後表示しない（利用者ごとの UserProperties に ID を 1 つだけ覚える）。
 * @param {Object} payload { id }（doGet が渡したお知らせの ID）
 */
function adbDismissNotice(payload) {
  return AdbSafeCall_(function() {
    var id = payload ? payload.id : undefined;
    if (typeof id !== "string" || !ADB_NOTICE_ID_RE.test(id)) throw AdbError_("INVALID_ARGUMENT", "invalid notice id");
    PropertiesService.getUserProperties().setProperty(ADB_NOTICE_DISMISSED_PROPERTY, id);
    return { ok: true };
  });
}
