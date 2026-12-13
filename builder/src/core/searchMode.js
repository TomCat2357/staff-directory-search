// 検索の実行のしかた（モード）の検証と、この端末への保存（localStorage。テーマ・表示件数と同じやり方）。
// - "auto": 入力が止まってから（設定の遅延ミリ秒後に）自動で検索する（従来の動き・既定）。
// - "button": 検索ボタンを押したとき（または Enter キー）だけ検索する。入力の途中では検索を送らない。

export const SEARCH_MODE_STORAGE_KEY = "AddressDB.searchMode";
export const SEARCH_MODE_AUTO = "auto";
export const SEARCH_MODE_BUTTON = "button";
export const SEARCH_MODES = [SEARCH_MODE_AUTO, SEARCH_MODE_BUTTON];
export const DEFAULT_SEARCH_MODE = SEARCH_MODE_AUTO;

/** 値が "auto" か "button" ならそのまま、それ以外は null。 */
export function parseSearchMode(input) {
  return SEARCH_MODES.includes(input) ? input : null;
}

/** この端末に覚えているモード。無い・壊れている・読めないなら既定（自動）。 */
export function readStoredSearchMode(storage = globalThis.localStorage) {
  try {
    return parseSearchMode(storage?.getItem(SEARCH_MODE_STORAGE_KEY)) ?? DEFAULT_SEARCH_MODE;
  } catch {
    return DEFAULT_SEARCH_MODE;
  }
}

/** モードをこの端末に覚える（覚えられなくても今回の動作には使える）。 */
export function writeStoredSearchMode(value, storage = globalThis.localStorage) {
  try {
    storage?.setItem(SEARCH_MODE_STORAGE_KEY, String(value));
  } catch {
    // 保存できなくても動作に影響しない
  }
}
