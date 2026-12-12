/**
 * lastQuery.gs
 * 最後の検索語。利用者ごとに 1 つ、UserProperties に持つ（端末には保存しない。別の端末で開いても同じ検索語から始まる）。
 * doGet（Code.gs）が window.__ADB_LAST_QUERY__ として差し込むので、読み出しの RPC は無い。
 * 保存は adbSaveLastQuery（クライアントが入力の合間にまとめて呼ぶ）。
 */

var ADB_LAST_QUERY_PROPERTY = "addressDB.lastQuery.v1";
var ADB_LAST_QUERY_MAX_BYTES = 4096;

/** doGet 用。UserProperties を読み出し済みの生の値から（無ければ ""）。 */
function adbLastQueryFromRaw_(raw) {
  return typeof raw === "string" ? raw : "";
}

/**
 * google.script.run 用: 最後の検索語を保存する。空文字なら消す。
 * @param {Object} payload { query: string }（4096 バイトまで。超えたら INVALID_ARGUMENT で保存しない）
 */
function adbSaveLastQuery(payload) {
  return AdbSafeCall_(function () {
    var query = payload ? payload.query : undefined;
    if (typeof query !== "string") throw AdbError_("INVALID_ARGUMENT", "query is required");
    if (Utilities.newBlob(query).getBytes().length > ADB_LAST_QUERY_MAX_BYTES) throw AdbError_("INVALID_ARGUMENT", "query is too long");
    var props = PropertiesService.getUserProperties();
    if (query) props.setProperty(ADB_LAST_QUERY_PROPERTY, query); else props.deleteProperty(ADB_LAST_QUERY_PROPERTY);
    return { ok: true };
  });
}
