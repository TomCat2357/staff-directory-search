/**
 * userId.gs
 * 利用者 ID（64 桁の 16 進文字列）。利用者ごとに 1 つ、UserProperties に乱数で作って持つ
 * （executeAs が USER_ACCESSING なので、UserProperties は利用者ごとに分かれる）。メールアドレスは使わない
 * （このアプリは利用者のメールアドレスを取得しない。userinfo.email のスコープも要らない）。
 *
 * 使い道は目印だけ: お気に入りのタブ間通知の宛先（BroadcastChannel の名前）、お気に入りの保存時の本人確認。秘密ではない。
 * doGet（Code.gs）が window.__ADB_USER_ID__ として差し込む。
 */

var ADB_USER_ID_PROPERTY = "addressDB.userId.v1";
var ADB_USER_ID_LOCK_WAIT_MS = 10000;

function adbValidUserId_(v) {
  return typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
}

/** 新しい利用者 ID。getUuid を 4 回つなげて SHA-256（16 進）。 */
function adbNewUserId_() {
  var seed = Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid();
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, seed, Utilities.Charset.UTF_8);
  return digest.map(function (byte) { var value = (byte < 0 ? byte + 256 : byte).toString(16); return value.length === 1 ? "0" + value : value; }).join("");
}

/** 保存済みの利用者 ID。無い・壊れていれば ""（作らない）。 */
function adbStoredUserId_() {
  var v = PropertiesService.getUserProperties().getProperty(ADB_USER_ID_PROPERTY);
  return adbValidUserId_(v) ? v : "";
}

/** 利用者 ID。無ければ作る（作るときだけ利用者のロックの中で読み直してから書く）。壊れた値は目印にすぎないので作り直す。 */
function adbUserId_() {
  var id = adbStoredUserId_();
  if (id) return id;
  var lock = LockService.getUserLock();
  try {
    lock.waitLock(ADB_USER_ID_LOCK_WAIT_MS);
  } catch (e) {
    throw AdbError_("TEMPORARY_ERROR", "user id lock unavailable");
  }
  try {
    id = adbStoredUserId_();
    if (!id) {
      id = adbNewUserId_();
      PropertiesService.getUserProperties().setProperty(ADB_USER_ID_PROPERTY, id);
    }
    return id;
  } finally {
    try { lock.releaseLock(); } catch (e2) { /* ignore */ }
  }
}

/** doGet 用。UserProperties を読み出し済みの生の値から。既にあれば追加の読み出しをしない。無いとき（初回）だけ作る。失敗は null。 */
function adbUserIdFromRawOrNull_(raw) {
  try { return adbValidUserId_(raw) ? raw : adbUserId_(); } catch (e) { return null; }
}
