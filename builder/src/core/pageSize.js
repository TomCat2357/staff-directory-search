// 1ページの表示件数の検証と、この端末への保存（localStorage。テーマと同じやり方）。設定画面の入力と起動時の読み込みの両方で使う。
import { MIN_PAGE_SIZE, MAX_PAGE_SIZE, DEFAULT_PAGE_SIZE } from "./constants.js";

export const PAGE_SIZE_STORAGE_KEY = "AddressDB.pageSize";

/**
 * 入力（文字列・数値）を表示件数として解釈する。1〜100 の整数（全角数字・前後の空白は可）なら数値を、
 * それ以外（空・小数・範囲外・数字以外）は null を返す。
 */
export function parsePageSize(input) {
  if (typeof input === "number") return Number.isInteger(input) && input >= MIN_PAGE_SIZE && input <= MAX_PAGE_SIZE ? input : null;
  if (typeof input !== "string") return null;
  const s = input.trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  if (!/^\d{1,6}$/.test(s)) return null;
  const n = Number(s);
  return n >= MIN_PAGE_SIZE && n <= MAX_PAGE_SIZE ? n : null;
}

/** この端末に覚えている表示件数。無い・壊れている・読めないなら既定（50件）。 */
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
