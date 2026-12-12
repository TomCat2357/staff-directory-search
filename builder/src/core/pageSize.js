// 1ページの表示件数の検証と、この端末への保存（localStorage。テーマと同じやり方）。設定画面の入力と起動時の読み込みの両方で使う。
import { PAGE_SIZE_OPTIONS, DEFAULT_PAGE_SIZE } from "./constants.js";

export const PAGE_SIZE_STORAGE_KEY = "AddressDB.pageSize";

/** 値（文字列・数値）が選択肢（10・15・20・50・100）のどれかならその数値を、それ以外は null を返す。 */
export function parsePageSize(input) {
  if (typeof input !== "number" && !(typeof input === "string" && /^\d+$/.test(input))) return null;
  const n = Number(input);
  return PAGE_SIZE_OPTIONS.includes(n) ? n : null;
}

/** この端末に覚えている表示件数。無い・選択肢に無い（以前の版の自由入力の値など）・読めないなら既定（50件）。 */
export function readStoredPageSize(storage = globalThis.localStorage) {
  try {
    return parsePageSize(storage?.getItem(PAGE_SIZE_STORAGE_KEY)) ?? DEFAULT_PAGE_SIZE;
  } catch {
    return DEFAULT_PAGE_SIZE;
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
