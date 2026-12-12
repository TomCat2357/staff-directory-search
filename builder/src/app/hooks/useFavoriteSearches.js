// お気に入り検索（名前＋検索条件）のフック。上限 MAX_FAVORITE_SEARCHES 件で、埋まっているときは
// 自動削除せず登録を断る（呼び出し側で案内文言を出す）。
// お気に入りはサーバーの UserProperties とメモリだけで持ち、ブラウザには永続化しない（本体は favoriteStore.js）。

import { useEffect, useState, useSyncExternalStore } from "react";
import { MAX_FAVORITE_SEARCHES } from "../../core/constants.js";
import { fetchGasApi, hasScriptRun } from "../../services/gasClient.js";
import { createFavoriteStore, shouldWarnBeforeUnload, takeInjectedFavorites } from "./favoriteStore.js";

// { ok:false } は code・result 付きの例外になる（code が無い失敗は、ストアが一時的な失敗として再送する）。
// 失敗は画面の保存状態に出すので、console には出さない。
const callFavoriteApi = (functionName, payload) => fetchGasApi(functionName, payload, "favorite sync failed", { quiet: true });

const openBroadcastChannel = (name) => (typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(name));

export function useFavoriteSearches() {
  const [store] = useState(() => createFavoriteStore({
    callApi: callFavoriteApi,
    hasApi: Boolean(hasScriptRun()),
    takeInitial: takeInjectedFavorites,
    openChannel: openBroadcastChannel,
  }));
  const state = useSyncExternalStore(store.subscribe, store.getState);

  useEffect(() => {
    store.start();
    const onOnline = () => store.retry();
    // サーバーに未保存の変更があるまま閉じようとしたら警告する。
    const onBeforeUnload = (event) => {
      if (!shouldWarnBeforeUnload(store.getState())) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("beforeunload", onBeforeUnload);
      store.stop();
    };
  }, [store]);

  return {
    favorites: state.favorites,
    loaded: state.loaded,
    isFull: state.favorites.length >= MAX_FAVORITE_SEARCHES,
    syncStatus: state.syncStatus,
    pending: state.pending,
    addFavorite: store.addFavorite,
    removeFavorite: store.removeFavorite,
    retrySync: store.retry,
  };
}
