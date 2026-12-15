// 名簿の検索をサーバー（adbSearchStaff）へ送り、表示するページの行を状態として返すフック。名簿は端末に持たない。
// サーバーは表示するページの人だけを返して数えるので、ページ・表示件数・並べ替えが変わったら、足りない範囲だけを取りに行く
// （受け取ったページはこの検索語の間メモリに覚え、戻っても取り直さない。core/pageCache.js）。
// 検索語（trim 後）が空なら送らず idle。送っている間は前の行を残したまま loading。
// 遅れて届いた古い応答は捨てる（latestRunner.js）。

import { useEffect, useRef, useState } from "react";
import { hasScriptRun, searchStaff } from "../../services/gasClient.js";
import { mockSearchStaff } from "../../services/mockStaffData.js";
import { createLatestRunner } from "./latestRunner.js";
import { createPageCache, sortKeyOf } from "../../core/pageCache.js";

const IDLE = { status: "idle", rows: [], total: 0, available: 0, loadedRows: [], error: null };
const MAX_REFETCH = 2; // 名簿の世代が変わって受け取ったページを捨てたときに取り直す回数

/**
 * @param {string} query
 * @param {{ page: number, pageSize: number, sort: { key: string|null, dir: "asc"|"desc" } }} view
 * @returns {{ status: "idle"|"loading"|"done"|"error", rows: object[], total: number, available: number, loadedRows: object[], error: string|null }}
 *   rows = 表示するページの行、available = ページを送って見られる人数（先頭 maxRows 人まで）、loadedRows = 受け取った全員（選択・コピー用）。
 */
export function useStaffSearch(query, { page, pageSize, sort }) {
  const [state, setState] = useState(IDLE);
  const runnerRef = useRef(null);
  const cacheRef = useRef(null);
  const queryRef = useRef("");
  if (runnerRef.current === null) runnerRef.current = createLatestRunner();
  if (cacheRef.current === null) cacheRef.current = createPageCache();
  const sortKey = sortKeyOf(sort);
  const sortKeyName = sort?.key ?? null;
  const sortDir = sort?.dir ?? "asc";

  useEffect(() => {
    const runner = runnerRef.current;
    const cache = cacheRef.current;
    const q = String(query ?? "").trim();
    if (q !== queryRef.current) {
      queryRef.current = q;
      cache.reset();
    }
    if (!q) {
      runner.cancel();
      setState(IDLE);
      return;
    }
    const offset = page * pageSize;
    const show = () => {
      const info = cache.info() || { total: 0, available: 0 };
      setState({ status: "done", rows: cache.rowsFor(sortKey, offset, pageSize), ...info, loadedRows: cache.allRows(), error: null });
    };
    const fetchMissing = (tries) => {
      const range = cache.missingRange(sortKey, offset, pageSize);
      if (!range) {
        runner.cancel();
        show();
        return;
      }
      setState((prev) => ({ ...prev, status: "loading", error: null }));
      const request = { ...range, sort: sortKeyName ? { key: sortKeyName, dir: sortDir } : null };
      runner.run(() => (hasScriptRun() ? searchStaff(q, request) : mockSearchStaff(q, request)), (result) => {
        if (result.ok) {
          cache.store(sortKey, result.value);
          if (tries < MAX_REFETCH && cache.missingRange(sortKey, offset, pageSize)) fetchMissing(tries + 1);
          else show();
        } else {
          // 古い行を出したままにしない（上限に達したときなど）。件数は残してページを戻れるようにする。
          const info = cache.info() || { total: 0, available: 0 };
          setState({ status: "error", rows: [], ...info, loadedRows: cache.allRows(), error: result.error?.message || "検索できませんでした" });
        }
      });
    };
    fetchMissing(0);
  }, [query, page, pageSize, sortKey, sortKeyName, sortDir]);

  return state;
}
