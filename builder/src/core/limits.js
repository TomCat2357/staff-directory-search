// 1 回の検索で返る人数・1 ページの表示件数の選択肢・検索の遅延の上限と既定。
// 既定値はここに持ち（サーバーの gas/limits.gs と同じ値）、doGet が差し込んだ window.__ADB_LIMITS__（スクリプトプロパティで上書きした値）があればそれを使う。
// 差し込まれた値はサーバーで検証済みだが、形が崩れている項目は既定値に戻す。
import { PAGE_SIZE_OPTIONS, DEFAULT_PAGE_SIZE } from "./constants.js";

export const DEFAULT_LIMITS = Object.freeze({
  maxRows: 50,
  pageSizeOptions: Object.freeze([...PAGE_SIZE_OPTIONS]),
  defaultPageSize: DEFAULT_PAGE_SIZE,
  searchDelayMaxMs: 5000,
  searchDelayDefaultMs: 800,
});

const NO_MAX = 999999999; // 1 回の人数・選択肢には上限を設けない（サーバーが読める 9 桁まで）
const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

/** 差し込まれた値（任意の形）から上限と既定を作る。崩れている項目は既定値。 */
export function normalizeLimits(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const D = DEFAULT_LIMITS;
  const maxRows = isInt(r.maxRows, 1, NO_MAX) ? r.maxRows : D.maxRows;
  // 1 回の人数より多い値は 1 回の人数にそろえ、同じ値は 1 つにまとめて昇順に並べる。
  const capToRows = (list) => [...new Set(list.map((n) => Math.min(n, maxRows)))].sort((a, b) => a - b);
  const valid = Array.isArray(r.pageSizeOptions) && r.pageSizeOptions.length && r.pageSizeOptions.every((n) => isInt(n, 1, NO_MAX));
  const options = capToRows(valid ? r.pageSizeOptions : [...D.pageSizeOptions]);
  const wantDefault = isInt(r.defaultPageSize, 1, NO_MAX) ? Math.min(r.defaultPageSize, maxRows) : null;
  let defaultPageSize = options.includes(wantDefault) ? wantDefault : null;
  if (defaultPageSize === null) defaultPageSize = options.includes(D.defaultPageSize) ? D.defaultPageSize : options[options.length - 1];
  const searchDelayMaxMs = isInt(r.searchDelayMaxMs, 0, 60000) ? r.searchDelayMaxMs : D.searchDelayMaxMs;
  let searchDelayDefaultMs = isInt(r.searchDelayDefaultMs, 0, 60000) ? r.searchDelayDefaultMs : D.searchDelayDefaultMs;
  if (searchDelayDefaultMs > searchDelayMaxMs) searchDelayDefaultMs = searchDelayMaxMs;
  return Object.freeze({ maxRows, pageSizeOptions: Object.freeze(options), defaultPageSize, searchDelayMaxMs, searchDelayDefaultMs });
}

let cached = null;

/** この画面で使う上限と既定（doGet が差し込んだ値。無ければ既定値）。 */
export function getLimits() {
  if (cached) return cached;
  let raw = null;
  try {
    raw = typeof window !== "undefined" ? window.__ADB_LIMITS__ : null;
  } catch {
    raw = null;
  }
  cached = normalizeLimits(raw);
  return cached;
}
