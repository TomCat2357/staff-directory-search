/**
 * sheetFormat.gs
 * 指定スプレッドシートの名簿シートの形式（読む側）。書く側は指定スプレッドシートに貼り付けるスクリプト（sheet/Code.gs）。
 * 形式を変えるときは両方を合わせること（builder/src/services/sheetScript.test.js が「書いたものを読める」ことを検証する）。
 *   1 行目 = A1「取得日時」・B1 書き出しを始めた日時（yyyy-MM-dd HH:mm:ss、Asia/Tokyo）
 *            / 「更新日時」の右隣 = 書き出しが完了した日時（ISO 8601） / 「自動更新」の右隣 = 定期更新の頻度と時刻（none / yearly@3 など）
 *   2 行目 = 見出し / 3 行目以降 = データ
 * 全セルが文字列。配列項目（emails）は JSON で 1 セル。
 * 数式中和: 数式の先頭文字（= + - @ タブ CR）で始まる値（先頭に ' が連なる値を含む）には先頭に ' が足されているので、
 * 読み戻すときに 1 つ外す（往復で元の値に戻る）。
 */

var ADB_SHEET_FETCHED_LABEL = "取得日時";
/** 以前の形式（日付だけ）の見出し。読み取りでは受け付ける。 */
var ADB_SHEET_FETCHED_LABEL_LEGACY = "取得年月日";
var ADB_SHEET_UPDATED_LABEL = "更新日時";
var ADB_SHEET_SCHEDULE_LABEL = "自動更新";
var ADB_SHEET_DATETIME_FORMAT = "yyyy-MM-dd HH:mm:ss";
var ADB_SHEET_SCHEDULE_DEFAULT_HOUR = 3;
var ADB_STAFF_SHEET_COLUMNS = [
  { key: "name", label: "氏名" },
  { key: "family", label: "氏", optional: true },
  { key: "given", label: "名", optional: true },
  { key: "email", label: "mail1" },
  { key: "email2", label: "mail2" },
  { key: "phone", label: "所属電話番号" },
  { key: "department", label: "所属" },
  { key: "title", label: "役職" },
  { key: "emails", label: "全メールアドレス(JSON)", json: true }
];

function AdbUnescapeSheetCell_(s) {
  return /^'+[=+\-@\t\r]/.test(s) ? s.substring(1) : s;
}

function AdbCellText_(v) {
  if (v === null || v === undefined) return "";
  if (Object.prototype.toString.call(v) === "[object Date]") return Utilities.formatDate(v, ADB_TZ, ADB_SHEET_DATETIME_FORMAT);
  return String(v);
}

/** シートの日時（ISO 8601、または yyyy-MM-dd HH:mm:ss の日本時間）を ISO 8601（UTC）にする。空・不正なら ""。 */
function AdbSheetDateToIso_(text) {
  text = String(text === null || text === undefined ? "" : text).trim();
  if (!text) return "";
  var m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/.exec(text);
  var ms = Date.parse(m ? m[1] + "T" + m[2] + "+09:00" : text);
  return isNaN(ms) ? "" : new Date(ms).toISOString();
}

/** 「自動更新」の値（none / yearly@3 など）を { frequency, hour } にする。不正なら null。時刻が無い・不正なら 3 時。 */
function AdbParseScheduleCell_(text) {
  var m = /^(none|yearly|twice|monthly)(?:@(\d{1,2}))?$/.exec(String(text === null || text === undefined ? "" : text).trim());
  if (!m) return null;
  var hour = m[2] === undefined ? ADB_SHEET_SCHEDULE_DEFAULT_HOUR : Number(m[2]);
  return { frequency: m[1], hour: hour >= 0 && hour <= 23 ? hour : ADB_SHEET_SCHEDULE_DEFAULT_HOUR };
}

/**
 * 1 行目から { updatedAt, schedule } を読む（ラベルを探して右隣の値を使う）。
 * updatedAt は ISO 8601。「更新日時」が無いシート（以前の形式）は取得日時（B1）で代用する。schedule は記載が無ければ null。
 */
function AdbSheetMetaFromTopRow_(first) {
  first = first || [];
  var right = function(label) {
    for (var c = 2; c + 1 < first.length; c++) {
      if (AdbCellText_(first[c]).trim() === label) return AdbCellText_(first[c + 1]).trim();
    }
    return "";
  };
  return {
    updatedAt: AdbSheetDateToIso_(right(ADB_SHEET_UPDATED_LABEL)) || AdbSheetDateToIso_(AdbCellText_(first[1])),
    schedule: AdbParseScheduleCell_(right(ADB_SHEET_SCHEDULE_LABEL))
  };
}

/**
 * 先頭 2 行（values[0], values[1]）を検証し、{ index: { key: 列番号 }, fetchedDate, meta: { updatedAt, schedule } } を返す。
 * 形式が合わなければ SHEET_FORMAT。
 */
function AdbParseSheetHeader_(values) {
  var first = values && values[0] ? values[0] : [];
  var head = values && values[1] ? values[1] : [];
  var a1 = AdbCellText_(first[0]).trim();
  if (a1 !== ADB_SHEET_FETCHED_LABEL && a1 !== ADB_SHEET_FETCHED_LABEL_LEGACY) {
    throw AdbError_("SHEET_FORMAT", "指定スプレッドシートの形式が正しくありません（A1 が「" + ADB_SHEET_FETCHED_LABEL + "」ではありません）");
  }
  var index = {};
  var missing = [];
  for (var i = 0; i < ADB_STAFF_SHEET_COLUMNS.length; i++) {
    var col = ADB_STAFF_SHEET_COLUMNS[i];
    var found = -1;
    for (var c = 0; c < head.length; c++) {
      if (AdbCellText_(head[c]).trim() === col.label) { found = c; break; }
    }
    if (found >= 0) index[col.key] = found; else if (!col.optional) missing.push(col.label);
  }
  if (missing.length) {
    throw AdbError_("SHEET_FORMAT", "指定スプレッドシートの形式が正しくありません（2 行目に必須の見出しがありません: " + missing.join("、") + "）");
  }
  return { index: index, fetchedDate: AdbCellText_(first[1]).trim(), meta: AdbSheetMetaFromTopRow_(first) };
}

/** データ 1 行を職員行オブジェクトへ戻す。全セル空なら null。 */
function AdbDecodeStaffRow_(cells, index, rowNumber) {
  var row = {};
  var any = false;
  for (var i = 0; i < ADB_STAFF_SHEET_COLUMNS.length; i++) {
    var col = ADB_STAFF_SHEET_COLUMNS[i];
    var text = index[col.key] === undefined ? "" : AdbCellText_(cells[index[col.key]]);
    if (text !== "") any = true;
    text = AdbUnescapeSheetCell_(text);
    if (col.json) {
      var arr = [];
      if (text !== "") {
        try { arr = JSON.parse(text); } catch (e) { arr = null; }
        if (!Array.isArray(arr)) {
          throw AdbError_("SHEET_FORMAT", "指定スプレッドシートの形式が正しくありません（" + rowNumber + " 行目の「" + col.label + "」が配列ではありません）");
        }
        arr = arr.map(function(x) { return String(x); });
      }
      row[col.key] = arr;
    } else {
      row[col.key] = text;
    }
  }
  return any ? row : null;
}
