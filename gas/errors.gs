/**
 * errors.gs
 * google.script.run 公開関数の共通例外ハンドリング（nfbSafeCall_ 相当）
 */

/**
 * fn を実行し、例外は握って { ok:false, error } に変換して返す。
 * @param {Function} fn - 引数なしの関数。正常時は { ok:true, ... } を返す想定。
 * @return {Object} fn の戻り値、または { ok:false, error }
 */
function AdbSafeCall_(fn) {
  try {
    return fn();
  } catch (err) {
    return { ok: false, code: (err && err.code) ? err.code : "INTERNAL_ERROR", error: (err && err.message) ? err.message : String(err) };
  }
}

/** code 付きの Error を作る（AdbSafeCall_ が { ok:false, code, error } に変換する）。 */
function AdbError_(code, message) {
  var err = new Error(message);
  err.code = code;
  return err;
}
