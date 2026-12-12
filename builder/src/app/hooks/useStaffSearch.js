// 名簿の検索をサーバー（adbSearchStaff）へ送り、結果を状態として返すフック。名簿は端末に持たない。
// 検索語（trim 後）が空なら送らず idle。送っている間は前の結果を残したまま loading。
// 遅れて届いた古い検索の結果は捨てる（latestRunner.js）。

import { useEffect, useRef, useState } from "react";
import { hasScriptRun, searchStaff } from "../../services/gasClient.js";
import { mockSearchStaff } from "../../services/mockStaffData.js";
import { createLatestRunner } from "./latestRunner.js";

const IDLE = { status: "idle", rows: [], total: 0, remaining: null, error: null };

/** @returns {{ status: "idle"|"loading"|"done"|"error", rows: object[], total: number, remaining: {people:number, searches:number}|null, error: string|null }} */
export function useStaffSearch(query) {
  const [state, setState] = useState(IDLE);
  const runnerRef = useRef(null);
  if (runnerRef.current === null) runnerRef.current = createLatestRunner();

  useEffect(() => {
    const runner = runnerRef.current;
    const q = String(query ?? "").trim();
    if (!q) {
      runner.cancel();
      setState((prev) => ({ ...IDLE, remaining: prev.remaining }));
      return;
    }
    setState((prev) => ({ ...prev, status: "loading", error: null }));
    runner.run(() => (hasScriptRun() ? searchStaff(q) : mockSearchStaff(q)), (result) => {
      if (result.ok) {
        const { rows, total, remaining } = result.value;
        setState({ status: "done", rows: rows || [], total: total ?? 0, remaining: remaining ?? null, error: null });
      } else {
        // 古い結果を出したままにしない（上限に達したときなど）。残り枠だけは前の値を残す。
        setState((prev) => ({ status: "error", rows: [], total: 0, remaining: prev.remaining, error: result.error?.message || "検索できませんでした" }));
      }
    });
  }, [query]);

  return state;
}
