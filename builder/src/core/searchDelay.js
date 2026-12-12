// 検索の遅延（入力が止まってから検索を送るまでの待ち時間）の検証と、この端末への保存（localStorage。テーマと同じやり方）。
// 検索はサーバーへ送り、利用回数に上限があるので、打鍵のたびには送らない。

export const SEARCH_DELAY_STORAGE_KEY = "AddressDB.searchDelayMs";
export const MIN_SEARCH_DELAY_MS = 0;
export const MAX_SEARCH_DELAY_MS = 5000;
export const DEFAULT_SEARCH_DELAY_MS = 800;

/** 入力（文字列・数値）を遅延ミリ秒として解釈する。0〜5000 の整数（全角数字・前後の空白は可）なら数値を、それ以外は null。 */
export function parseSearchDelay(input) {
  if (typeof input === "number") return Number.isInteger(input) && input >= MIN_SEARCH_DELAY_MS && input <= MAX_SEARCH_DELAY_MS ? input : null;
  if (typeof input !== "string") return null;
  const s = input.trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  if (!/^\d{1,6}$/.test(s)) return null;
  const n = Number(s);
  return n >= MIN_SEARCH_DELAY_MS && n <= MAX_SEARCH_DELAY_MS ? n : null;
}

/** この端末に覚えている遅延。無い・壊れている・読めないなら既定（800 ミリ秒）。 */
export function readStoredSearchDelay(storage = globalThis.localStorage) {
  try {
    return parseSearchDelay(storage?.getItem(SEARCH_DELAY_STORAGE_KEY)) ?? DEFAULT_SEARCH_DELAY_MS;
  } catch {
    return DEFAULT_SEARCH_DELAY_MS;
  }
}

/** 遅延をこの端末に覚える（覚えられなくても今回の動作には使える）。 */
export function writeStoredSearchDelay(value, storage = globalThis.localStorage) {
  try {
    storage?.setItem(SEARCH_DELAY_STORAGE_KEY, String(value));
  } catch {
    // 保存できなくても動作に影響しない
  }
}
