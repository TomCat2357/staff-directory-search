// 1ページの表示件数の検証と、この端末への保存（localStorage。テーマと同じやり方）。設定画面の入力と起動時の読み込みの両方で使う。
import { getLimits } from "./limits.js";

export const PAGE_SIZE_STORAGE_KEY = "AddressDB.pageSize";

/** 値（文字列・数値）が選択肢（既定は 10・15・20・50。スクリプトプロパティで変えられる）のどれかならその数値を、それ以外は null を返す。 */
export function parsePageSize(input, limits = getLimits()) {
  if (typeof input !== "number" && !(typeof input === "string" && /^\d+$/.test(input))) return null;
  const n = Number(input);
  return limits.pageSizeOptions.includes(n) ? n : null;
}

/** この端末に覚えている表示件数。無い・選択肢に無い（以前の版の自由入力の値・管理者が選択肢から外した値など）・読めないなら既定（50件）。 */
export function readStoredPageSize(storage = globalThis.localStorage, limits = getLimits()) {
  try {
    return parsePageSize(storage?.getItem(PAGE_SIZE_STORAGE_KEY), limits) ?? limits.defaultPageSize;
  } catch {
    return limits.defaultPageSize;
  }
}

/** 表示件数をこの端末に覚える（覚えられなくても今回の表示には使える）。 */
export function writeStoredPageSize(value, storage = globalThis.localStorage) {
  try {
    storage?.setItem(PAGE_SIZE_STORAGE_KEY, String(value));
  } catch {
    // 保存できなくても動作に影響しない
  }
}
