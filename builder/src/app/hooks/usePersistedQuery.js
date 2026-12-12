// 最後に使った検索ワードを覚えておき、次に開いたときそこから始めるためのフック。
// SearchPage の useState("") をそのまま置き換える。
// 保存先はサーバーの UserProperties（利用者ごと）で、端末には保存しない。起動時の値は doGet がページと一緒に渡すので、
// 問い合わせなしですぐ使える。変更は入力が止まってからまとめて保存する（lastQuerySync.js）。

import { useCallback, useRef, useState } from "react";
import { hasScriptRun, readLastQuery, saveLastQuery } from "../../services/gasClient.js";
import { createLastQuerySaver } from "./lastQuerySync.js";

export function usePersistedQuery() {
  const [query, setQueryState] = useState(readLastQuery);
  const saverRef = useRef(null);
  if (saverRef.current === null) {
    // 開発環境（google.script.run が無い）では保存しない（メモリのみ）。
    saverRef.current = createLastQuerySaver({ save: (q) => (hasScriptRun() ? saveLastQuery(q) : Promise.resolve()), initial: readLastQuery() });
  }

  const setQuery = useCallback((next) => {
    setQueryState(next);
    saverRef.current.set(next);
  }, []);

  return { query, setQuery };
}
