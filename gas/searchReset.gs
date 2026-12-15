/**
 * searchReset.gs
 * 公開 RPC adbResetSearchQuota（設定画面の「検索の上限のリセット」から呼ぶ）: 時限付きのリセットキーで、自分の検索の上限の記録（窓・日・週・月の人数と回数）を 0 に戻す。
 *
 * 管理者がウェブアプリのスクリプトプロパティ ADB_SEARCH_RESET_KEYS に、キーと期限（日本時間）の組を JSON で書く。
 *   例: {"spring-2026-abcd": "2026-12-20 18:00", "another-key-xyz": "2026-12-31"}
 *   キーは前後の空白を除いて 8 文字以上。期限は "yyyy-MM-dd HH:mm" ならその時刻まで、"yyyy-MM-dd" ならその日の終わりまで。
 *   JSON として読めない・形の合わない組は使えない（ほかの組は使える）。
 * 1 つのキーは、システム全体で 1 回だけ使える（誰かが使えば、ほかの人も使えない）。使ったキーはスクリプトプロパティ
 * ADB_SEARCH_RESET_USED に { キーのハッシュ: 使った時刻（ミリ秒） } で覚える（キーそのものは書かない）。
 * 1 年より前に使った記録は、そのキーが ADB_SEARCH_RESET_KEYS に残っていなければ、次に書くときに消す。
 */

var ADB_PROP_SEARCH_RESET_KEYS = "ADB_SEARCH_RESET_KEYS";
var ADB_PROP_SEARCH_RESET_USED = "ADB_SEARCH_RESET_USED";
var ADB_SEARCH_RESET_LEGACY_USED_PROPERTY = "addressDB.searchResetUsed.v1"; // 以前の版（1 人 1 回）の記録。リセットのときに消す
var ADB_SEARCH_RESET_USED_KEEP_MS = 365 * 24 * 3600 * 1000;
var ADB_SEARCH_RESET_KEY_MIN_LEN = 8;
var ADB_SEARCH_RESET_KEY_MAX_BYTES = 1024;
var ADB_SEARCH_RESET_LOCK_WAIT_MS = 10000;

/** 期限の文字列（日本時間）を解除の時刻（ミリ秒）にする。"yyyy-MM-dd" はその日の終わり。読めなければ null。 */
function AdbSearchResetExpires_(raw) {
  var s = String(raw === null || raw === undefined ? "" : raw).normalize("NFKC").trim().replace(/\//g, "-").replace("T", " ");
  var m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?: (\d{1,2}):(\d{2}))?$/);
  if (!m) return null;
  var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  var hasTime = m[4] !== undefined;
  var h = hasTime ? Number(m[4]) : 24, mi = hasTime ? Number(m[5]) : 0;
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 24 || mi > 59 || (h === 24 && mi > 0)) return null;
  var check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCMonth() !== mo - 1) return null; // 2/30 など
  return Date.UTC(y, mo - 1, d, h, mi) - ADB_JST_OFFSET_MS;
}

/** キーの印（使ったかどうかを覚えるため。キーそのものは書かない）。 */
function AdbSearchResetKeyId_(key) {
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, "reset:" + key, Utilities.Charset.UTF_8);
  return Utilities.base64Encode(digest).slice(0, 16);
}

/** ADB_SEARCH_RESET_KEYS（JSON）を { キー: 期限（ミリ秒） } にする。読めない・形の合わない組は除く。 */
function AdbSearchResetKeys_(raw) {
  var obj;
  try { obj = raw ? JSON.parse(String(raw)) : null; } catch (e) { obj = null; }
  var out = {};
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return out;
  for (var k in obj) {
    if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
    var key = String(k).trim();
    var until = typeof obj[k] === "string" ? AdbSearchResetExpires_(obj[k]) : null;
    if (key.length >= ADB_SEARCH_RESET_KEY_MIN_LEN && until !== null) out[key] = until;
  }
  return out;
}

/** ADB_SEARCH_RESET_USED（JSON）を { 印: 使った時刻 } にする。壊れていれば空。 */
function AdbSearchResetUsed_(raw) {
  var obj;
  try { obj = raw ? JSON.parse(String(raw)) : null; } catch (e) { obj = null; }
  return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
}

/**
 * 公開API（設定画面の「検索の上限のリセット」から呼ぶ。コンソールからも呼べる）: リセットキーで自分の検索の上限の記録を 0 に戻す。
 * @param {string} key 管理者から伝えられたキー
 * @return {Object} { ok: true } か { ok: false, code: "RESET_KEY_INVALID" | "RESET_KEY_USED" | ... , error }
 */
function adbResetSearchQuota(key) {
  return AdbSafeCall_(function() {
    var invalid = AdbError_("RESET_KEY_INVALID", "リセットキーが違うか、期限が切れています");
    if (typeof key !== "string" || Utilities.newBlob(key).getBytes().length > ADB_SEARCH_RESET_KEY_MAX_BYTES) throw invalid;
    var k = key.trim();
    if (!k) throw invalid;
    var id = AdbSearchResetKeyId_(k);

    // 使用済みの確認と記録はシステム全体で 1 回にするため、スクリプトロックの中で読み直す
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(ADB_SEARCH_RESET_LOCK_WAIT_MS)) throw AdbError_("TEMPORARY_ERROR", "混み合っています。しばらくしてからやり直してください");
    try {
      var sprops = PropertiesService.getScriptProperties();
      var sp = sprops.getProperties() || {};
      var keys = AdbSearchResetKeys_(sp[ADB_PROP_SEARCH_RESET_KEYS]);
      var now = Date.now();
      // 無い・期限切れのキーは違うキーと同じ答えにする（設定の有無を教えない）
      if (!Object.prototype.hasOwnProperty.call(keys, k) || now >= keys[k]) throw invalid;
      var used = AdbSearchResetUsed_(sp[ADB_PROP_SEARCH_RESET_USED]);
      if (Object.prototype.hasOwnProperty.call(used, id)) throw AdbError_("RESET_KEY_USED", "このリセットキーはもう使われています");

      // 先に使用済みを書く（書けなければリセットしない）。古い記録は、そのキーが設定に残っていなければ消す
      var listed = {};
      for (var lk in keys) listed[AdbSearchResetKeyId_(lk)] = true;
      var kept = {};
      for (var u in used) if (listed[u] || Number(used[u]) > now - ADB_SEARCH_RESET_USED_KEEP_MS) kept[u] = Number(used[u]) || now;
      kept[id] = now;
      sprops.setProperty(ADB_PROP_SEARCH_RESET_USED, JSON.stringify(kept));

      var props = PropertiesService.getUserProperties();
      var all = props.getProperties() || {};
      for (var name in all) {
        if (name === ADB_SEARCH_QUOTA_PROPERTY || name === ADB_SEARCH_LEGACY_QUOTA_PROPERTY || name === ADB_SEARCH_PERIOD_PROPERTY ||
            name === ADB_SEARCH_RESET_LEGACY_USED_PROPERTY || name.indexOf(ADB_SEARCH_SEEN_PROPERTY_PREFIX) === 0) {
          props.deleteProperty(name);
        }
      }
    } finally {
      lock.releaseLock();
    }
    return { ok: true };
  });
}
