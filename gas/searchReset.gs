/**
 * searchReset.gs
 * 公開 RPC adbResetSearchQuota（設定画面の「検索の上限のリセット」から呼ぶ）: 時限付きのリセットキーで、自分の検索の上限の記録（窓・日・週・月の人数と回数）を 0 に戻す。
 *
 * 管理者がウェブアプリのスクリプトプロパティに次の 2 つを設定する（どちらかが無い・不正ならリセットはできない）。
 *   ADB_SEARCH_RESET_KEY          キー（前後の空白を除いて 8 文字以上）
 *   ADB_SEARCH_RESET_KEY_EXPIRES  期限（日本時間）。"yyyy-MM-dd HH:mm" ならその時刻まで、"yyyy-MM-dd" ならその日の終わりまで
 * 同じキー（キーと期限の組）は 1 人 1 回だけ使える。使ったことは UserProperties の addressDB.searchResetUsed.v1 に
 * キーのハッシュで覚える（キーそのものは保存しない）。キーか期限を変えれば、もう一度使える。
 */

var ADB_PROP_SEARCH_RESET_KEY = "ADB_SEARCH_RESET_KEY";
var ADB_PROP_SEARCH_RESET_KEY_EXPIRES = "ADB_SEARCH_RESET_KEY_EXPIRES";
var ADB_SEARCH_RESET_USED_PROPERTY = "addressDB.searchResetUsed.v1";
var ADB_SEARCH_RESET_KEY_MIN_LEN = 8;
var ADB_SEARCH_RESET_KEY_MAX_BYTES = 1024;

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

/** キーと期限の組の印（使ったかどうかを覚えるため。キーそのものは保存しない）。 */
function AdbSearchResetKeyId_(key, expires) {
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, "reset:" + expires + ":" + key, Utilities.Charset.UTF_8);
  return Utilities.base64Encode(digest).slice(0, 16);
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
    var sp = PropertiesService.getScriptProperties().getProperties() || {};
    var want = String(sp[ADB_PROP_SEARCH_RESET_KEY] || "").trim();
    var until = AdbSearchResetExpires_(sp[ADB_PROP_SEARCH_RESET_KEY_EXPIRES]);
    // 設定が無い・短すぎる・期限が無い／切れているキーは使えない。違うキーと同じ答えにする（設定の有無を教えない）
    if (want.length < ADB_SEARCH_RESET_KEY_MIN_LEN || until === null || Date.now() >= until || key.trim() !== want) throw invalid;
    var id = AdbSearchResetKeyId_(want, until);

    var lock = LockService.getUserLock();
    if (!lock.tryLock(ADB_SEARCH_LOCK_WAIT_MS)) throw AdbError_("TEMPORARY_ERROR", "混み合っています。しばらくしてからやり直してください");
    try {
      var props = PropertiesService.getUserProperties();
      var all = props.getProperties() || {};
      if (all[ADB_SEARCH_RESET_USED_PROPERTY] === id) throw AdbError_("RESET_KEY_USED", "このリセットキーはもう使いました");
      for (var name in all) {
        if (name === ADB_SEARCH_QUOTA_PROPERTY || name === ADB_SEARCH_LEGACY_QUOTA_PROPERTY || name === ADB_SEARCH_PERIOD_PROPERTY ||
            name.indexOf(ADB_SEARCH_SEEN_PROPERTY_PREFIX) === 0) {
          props.deleteProperty(name);
        }
      }
      props.setProperty(ADB_SEARCH_RESET_USED_PROPERTY, id);
    } finally {
      lock.releaseLock();
    }
    return { ok: true };
  });
}
