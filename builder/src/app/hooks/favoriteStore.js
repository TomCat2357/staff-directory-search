// お気に入り検索の保持と保存。React に依存しない（フックは useFavoriteSearches.js）。
//
// 方針: お気に入りはサーバー（UserProperties）とこのメモリだけで持ち、ブラウザには永続化しない
// （IndexedDB・localStorage・sessionStorage を使わない）。
// - 起動時は、doGet が差し込んだ値（takeInitial）があればそれを初期状態にして RPC を呼ばない。無い・形が不正なら adbGetFavoriteSearches で読む。
//   差し込み値を使うのは起動の 1 回だけ。他タブ通知・再試行・保存時の競合では必ずサーバーへ問い合わせる（保存は revision で照合されるので、古くても上書きしない）。
// - 変更は adbSaveFavoriteSearches で保存する（revision・競合処理は favoriteSync.js）。
// - 保存に失敗したら決まった間隔（下の RETRY_DELAYS_MS）で再送する。未保存の間は pending=true（画面に表示し、閉じる前に警告する）。
// - 他のタブとは BroadcastChannel で「変更があった」と知らせ合うだけ。受け取ったらサーバーから読み直す。

import { MAX_FAVORITE_SEARCHES } from "../../core/constants.js";
import { cancelledError, nextLocalVersion, normalizeFavorite, normalizeLocalRecord, recordFromRemote, applySyncedRecordIfCurrent, syncFavoriteState } from "./favoriteSync.js";

// ---------------------------------------------------------------- タブ間の連絡
// BroadcastChannel `AddressDB:favorites:<userId>` は「変更があった」と知らせるだけで、お気に入りの中身は運ばない。
// 受け取ったタブはサーバーから読み直す（古い写しを適用しない）。
export const favoriteChannelName = (userId) => `AddressDB:favorites:${userId}`;
export const FAVORITE_CHANGED_MESSAGE = Object.freeze({ type: "favorite-state-changed" });
export const isFavoriteStateChangedMessage = (event) => event?.data?.type === FAVORITE_CHANGED_MESSAGE.type;

// ---------------------------------------------------------------- 再送の間隔
// 一時的な失敗は 1 秒 → 5 秒 → 30 秒の間隔で再送する。使い切ったら自動では再送しない（再試行ボタン・オンライン復帰で再送）。
const RETRY_DELAYS_MS = Object.freeze([1000, 5000, 30000]);
const isAttempt = (attempt) => Number.isInteger(attempt) && attempt >= 0;

export const canRetryFavoriteSync = (status, attempt) =>
  status === "temporary-error" && isAttempt(attempt) && attempt < RETRY_DELAYS_MS.length;

export const getFavoriteSyncRetryDelay = (attempt) =>
  RETRY_DELAYS_MS[Math.min(isAttempt(attempt) ? attempt : 0, RETRY_DELAYS_MS.length - 1)];

// ---------------------------------------------------------------- 起動時の差し込み値
// doGet が window.__ADB_FAVORITES__ として差し込んだ起動時のお気に入りを取り出す。
// 取り出したら参照を消す（一度しか使わない。他タブ通知・再試行・競合処理では再利用せずサーバーへ問い合わせる）。
export const takeInjectedFavorites = (win = typeof window === "undefined" ? null : window) => {
  if (!win) return null;
  const value = win.__ADB_FAVORITES__;
  try { delete win.__ADB_FAVORITES__; } catch { win.__ADB_FAVORITES__ = undefined; }
  return value ?? null;
};

// ---------------------------------------------------------------- 画面に出す保存状態
// 状態: loaded（サーバーから読めたか）、syncStatus、pending（サーバーに未保存の変更があるか）。

/** サーバーに未保存の変更があるまま閉じようとしたときだけ警告する。 */
export const shouldWarnBeforeUnload = (state) => state?.pending === true;

/**
 * @returns {{kind:'none'|'loading'|'saving'|'saved'|'failed'|'permanent'|'unavailable', message:string, canRetry:boolean}}
 */
export function describeFavoriteStatus({ loaded, syncStatus, pending }) {
  if (!loaded) {
    if (syncStatus === "unavailable") return { kind: "unavailable", message: "お気に入りが使えません（サーバーに接続できません）。検索は引き続き使えます。", canRetry: true };
    return { kind: "loading", message: "お気に入りを読み込み中…", canRetry: false };
  }
  if (syncStatus === "permanent-error") return { kind: "permanent", message: "お気に入りを保存できません。変更はサーバーに反映されていません。", canRetry: false };
  if (syncStatus === "temporary-error" && pending) return { kind: "failed", message: "お気に入りの保存に失敗しました。再送します。", canRetry: true };
  if (pending) return { kind: "saving", message: "お気に入りを保存中…", canRetry: false };
  if (syncStatus === "synced") return { kind: "saved", message: "お気に入りを保存しました", canRetry: false };
  return { kind: "none", message: "", canRetry: false };
}

// ---------------------------------------------------------------- ストア本体

const PERMANENT_CODES = new Set(["INVALID_ARGUMENT", "STORAGE_LIMIT", "CORRUPT_STATE", "AUTH", "REVISION_OVERFLOW"]);
export const statusForError = (error) => (PERMANENT_CODES.has(error?.code) ? "permanent-error" : "temporary-error");

const emptyRecord = () => ({ state: { items: [], tombstones: {} }, syncedRevision: 0, localVersion: 0, pending: false });
const initialState = () => ({ favorites: [], loaded: false, syncStatus: "idle", pending: false });
// 差し込み値（adbGetFavoriteSearches の戻りと同じ形）が使える形か。
const isUsableInitial = (value) =>
  Boolean(value) && typeof value === "object" && value.ok !== false &&
  typeof value.userId === "string" && value.userId !== "" &&
  typeof value.initialized === "boolean" &&
  Number.isSafeInteger(value.revision) && value.revision >= 0 &&
  Boolean(value.state) && typeof value.state === "object" &&
  Array.isArray(value.state.items) &&
  Boolean(value.state.tombstones) && typeof value.state.tombstones === "object" && !Array.isArray(value.state.tombstones);

/**
 * @param {object} deps
 * @param {(functionName: string, payload: object) => Promise<object>} deps.callApi GAS 呼び出し（失敗は例外。{ok:false} は code 付きの例外にして返すこと）
 * @param {() => (object|null)} [deps.takeInitial] 起動時に 1 回だけ呼ぶ。doGet が差し込んだお気に入り（取り出したら参照を消す）。無ければ null
 * @param {boolean} [deps.hasApi]       GAS 環境か。false（開発用）のときはメモリだけで動き、サーバー保存はしない
 * @param {(name: string) => ({postMessage: Function, close: Function, onmessage: any}|null)} [deps.openChannel]
 * @param {Function} [deps.setTimer]
 * @param {Function} [deps.clearTimer]
 * @param {() => number} [deps.now]
 * @param {() => string} [deps.newId]
 */
export function createFavoriteStore({
  callApi,
  hasApi = true,
  takeInitial = () => null,
  openChannel = () => null,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (timer) => clearTimeout(timer),
  now = () => Date.now(),
  newId = () => `fav-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
} = {}) {
  let generation = 0;
  let active = false;
  let state = initialState();
  let record = emptyRecord();
  let userId = null;
  let syncing = false;
  let syncGeneration = null;
  let requested = false;
  let reloadPending = false;
  let changeSeq = 0;
  let retryTimer = null;
  let retryAttempt = 0;
  let channel = null;
  const listeners = new Set();

  const live = (gen) => active && generation === gen;
  const emit = (patch) => {
    const next = { ...state, ...patch };
    if (Object.keys(patch).every((key) => Object.is(state[key], next[key]))) return;
    state = next;
    listeners.forEach((listener) => listener());
  };
  const publishRecord = () => emit({ favorites: record.state.items, pending: record.pending });
  const clearRetry = () => {
    if (retryTimer !== null) clearTimer(retryTimer);
    retryTimer = null;
  };
  /** 一時的な失敗の後、次の間隔で run を予約する。再送の回数を使い切っていれば何もしない。 */
  const scheduleRetry = (run) => {
    if (!canRetryFavoriteSync("temporary-error", retryAttempt)) return;
    const delay = getFavoriteSyncRetryDelay(retryAttempt);
    retryAttempt += 1;
    const timer = setTimer(() => {
      if (retryTimer !== timer) return; // 取り消し済み（clearRetry）か、別の予約に置き換わった
      retryTimer = null;
      run();
    }, delay);
    retryTimer = timer;
  };
  const notifyChanged = () => {
    try { channel?.postMessage(FAVORITE_CHANGED_MESSAGE); } catch { /* 通知できなくても保存は済んでいる */ }
  };

  // ---------------------------------------------------------------- 保存（サーバーと同期）
  const getRemote = (gen) => async () => {
    if (!live(gen)) throw cancelledError();
    const value = await callApi("adbGetFavoriteSearches", {});
    if (!value?.userId || value.userId !== userId) {
      throw Object.assign(new Error("favorite user identity mismatch"), { code: "CORRUPT_STATE" });
    }
    return value;
  };
  const saveRemote = (gen) => async (payload) => {
    if (!live(gen)) throw cancelledError();
    try {
      const value = await callApi("adbSaveFavoriteSearches", { ...payload, expectedUserId: userId });
      if (!value?.userId || value.userId !== userId) {
        throw Object.assign(new Error("favorite save user identity mismatch"), { code: "AUTH" });
      }
      return value;
    } catch (error) {
      if (error?.result?.userId && error.result.userId !== userId) error.code = "AUTH";
      throw error;
    }
  };

  function requestSync({ preserveRetry = false, gen = generation } = {}) {
    if (!live(gen) || !state.loaded || !hasApi) return;
    requested = true;
    clearRetry();
    if (!preserveRetry) retryAttempt = 0;
    if (syncing) return;
    syncing = true;
    syncGeneration = gen;
    (async () => {
      try {
        while (requested && live(gen)) {
          requested = false;
          try {
            const startSeq = changeSeq;
            const startLocalVersion = record.localVersion;
            const hadPending = record.pending;
            if (hadPending) emit({ syncStatus: "syncing" });
            const result = await syncFavoriteState(record, { isActive: () => live(gen), getRemote: getRemote(gen), saveRemote: saveRemote(gen) });
            if (!live(gen)) break;
            if (startSeq === changeSeq) {
              const applied = applySyncedRecordIfCurrent(record, result, startLocalVersion);
              record = applied.record;
              publishRecord();
              if (applied.shouldRetry) requested = true;
              else if (hadPending) notifyChanged();
            } else requested = true; // 同期中に変更が入った。続けてもう一度
            retryAttempt = 0;
            emit({ syncStatus: record.pending ? "syncing" : hadPending ? "synced" : "idle" });
          } catch (error) {
            if (!live(gen)) break;
            const status = statusForError(error);
            emit({ syncStatus: status });
            if (status !== "temporary-error") retryAttempt = 0;
            else if (!requested) scheduleRetry(() => requestSync({ preserveRetry: true, gen }));
          }
        }
      } finally {
        if (syncGeneration === gen) {
          syncing = false;
          syncGeneration = null;
          // 保存中に届いた通知は適用できないので、落ち着いてから読み直す
          if (live(gen) && reloadPending && !record.pending) reloadFromServer(gen);
        }
      }
    })();
  }

  // ---------------------------------------------------------------- 他タブからの通知 → サーバーから読み直す
  function reloadFromServer(gen = generation) {
    if (!live(gen) || !state.loaded) return;
    if (syncing || record.pending) return; // 保存側がサーバーの最新を読む。終わったら（未保存でなければ）読み直す
    reloadPending = false;
    requestSync({ gen });
  }
  const onChannelMessage = (gen) => (event) => {
    // 中身は見ない。サーバーを正として読み直す。
    if (!live(gen) || !isFavoriteStateChangedMessage(event)) return;
    reloadPending = true;
    reloadFromServer(gen);
  };

  // ---------------------------------------------------------------- 起動
  async function loadInitial(gen, injected = null) {
    try {
      const value = injected ?? await callApi("adbGetFavoriteSearches", {});
      if (!live(gen)) return;
      if (!value?.userId) throw Object.assign(new Error("favorite identity is unavailable"), { code: "CORRUPT_STATE" });
      userId = value.userId;
      record = recordFromRemote(value);
      retryAttempt = 0;
      const opened = openChannel(favoriteChannelName(userId));
      if (opened) {
        channel = opened;
        channel.onmessage = onChannelMessage(gen);
      }
      emit({ favorites: record.state.items, pending: false, loaded: true, syncStatus: "idle" });
    } catch (error) {
      if (!live(gen)) return;
      emit({ loaded: false, syncStatus: "unavailable" });
      if (statusForError(error) === "temporary-error") scheduleRetry(() => loadInitial(gen));
    }
  }

  function start() {
    stop();
    generation += 1;
    active = true;
    state = initialState();
    record = emptyRecord();
    userId = null;
    const gen = generation;
    if (!hasApi) {
      // 開発用（GAS なし）: メモリだけ。保存先が無いので未保存の印は付けない。
      userId = "local-dev";
      emit({ loaded: true });
      return;
    }
    emit({});
    let injected = null;
    try { injected = takeInitial(); } catch { injected = null; }
    loadInitial(gen, isUsableInitial(injected) ? injected : null);
  }

  function stop() {
    if (!active) return;
    active = false;
    generation += 1;
    clearRetry();
    syncing = false;
    syncGeneration = null;
    requested = false;
    reloadPending = false;
    retryAttempt = 0;
    if (channel) {
      channel.onmessage = null;
      try { channel.close(); } catch { /* 閉じられなくても影響はない */ }
      channel = null;
    }
  }

  /** 再試行（接続の回復・利用者の操作）。読めていなければ読み直し、保存に失敗していれば再送する。 */
  function retry() {
    if (!active || !hasApi) return;
    clearRetry();
    retryAttempt = 0;
    if (!state.loaded) {
      emit({ syncStatus: "idle" });
      loadInitial(generation);
    } else if (record.pending || state.syncStatus === "temporary-error") requestSync();
  }

  // ---------------------------------------------------------------- 変更（メモリ上で行い、サーバーへ保存する）
  function persistChange(change) {
    if (!active || !state.loaded) return false;
    const base = record;
    const localVersion = nextLocalVersion(base);
    const changed = change(base.state, localVersion);
    if (!changed) return false;
    record = normalizeLocalRecord({ ...base, state: { items: changed.items, tombstones: changed.tombstones }, localVersion, pending: hasApi });
    changeSeq += 1;
    publishRecord();
    requestSync();
    return true;
  }

  /** 1 件追加する。上限・未読込のときは追加せず false。 */
  function addFavorite({ name, query }) {
    return persistChange((current, localVersion) => {
      if (current.items.length >= MAX_FAVORITE_SEARCHES) return null;
      const favorite = normalizeFavorite({ id: newId(), name, query, savedAt: now(), updatedAt: now() });
      return { items: [...current.items, { ...favorite, localVersion }], tombstones: current.tombstones };
    });
  }

  function removeFavorite(id) {
    return persistChange((current, localVersion) => ({
      items: current.items.filter((favorite) => favorite.id !== id),
      tombstones: { ...current.tombstones, [id]: localVersion },
    }));
  }

  return {
    start,
    stop,
    retry,
    addFavorite,
    removeFavorite,
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
