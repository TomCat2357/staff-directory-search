// 検索の遅延（入力が止まってから検索を送るまでの待ち時間）の検証と、この端末への保存（localStorage。テーマと同じやり方）。
// 検索はサーバーへ送り、利用回数に上限があるので、打鍵のたびには送らない。

import { getLimits } from "./limits.js";

export const SEARCH_DELAY_STORAGE_KEY = "AddressDB.searchDelayMs";
export const MIN_SEARCH_DELAY_MS = 0;
// 最大と既定は core/limits.js（既定 5000・800。スクリプトプロパティで変えられる）。

/** 入力（文字列・数値）を遅延ミリ秒として解釈する。0〜最大（既定 5000）の整数（全角数字・前後の空白は可）なら数値を、それ以外は null。 */
export function parseSearchDelay(input, limits = getLimits()) {
  const max = limits.searchDelayMaxMs;
  if (typeof input === "number") return Number.isInteger(input) && input >= MIN_SEARCH_DELAY_MS && input <= max ? input : null;
  if (typeof input !== "string") return null;
  const s = input.trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  if (!/^\d{1,6}$/.test(s)) return null;
  const n = Number(s);
  return n >= MIN_SEARCH_DELAY_MS && n <= max ? n : null;
}

/** この端末に覚えている遅延。無い・壊れている・最大を超える・読めないなら既定（800 ミリ秒）。 */
export function readStoredSearchDelay(storage = globalThis.localStorage, limits = getLimits()) {
  try {
    return parseSearchDelay(storage?.getItem(SEARCH_DELAY_STORAGE_KEY), limits) ?? limits.searchDelayDefaultMs;
  } catch {
    return limits.searchDelayDefaultMs;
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
