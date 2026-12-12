// 検索ワードを持つフック。保存はせずメモリだけに持つ。
// 設定画面へ行って戻っても（SearchPage が作り直されても）残るが、アプリを開き直すと空から始まる。

import { useCallback, useState } from "react";

let sessionQuery = "";

export function useSessionQuery() {
  const [query, setQueryState] = useState(() => sessionQuery);
  const setQuery = useCallback((next) => {
    sessionQuery = next;
    setQueryState(next);
  }, []);
  return { query, setQuery };
}
