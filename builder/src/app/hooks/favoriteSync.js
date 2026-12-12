// お気に入りはサーバー（UserProperties）とメモリだけで持つ。ここはメモリ上のレコード
// （定義・tombstone・revision・未保存の印）の正規化と、サーバーとの revision/競合処理だけを担う。

const time = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const nonNegativeInteger = (value, fallback = 0) => Number.isInteger(value) && value >= 0 ? value : fallback;

/** 同期が打ち切られた（stop・再起動）ことを表す例外。 */
export const cancelledError = () => Object.assign(new Error("favorite sync was cancelled"), { code: "CANCELLED" });

// ---------------------------------------------------------------- 正規化
export const normalizeFavorite = (favorite, now = Date.now()) => ({
  id: String(favorite?.id || ""),
  name: String(favorite?.name || ""),
  query: String(favorite?.query || ""),
  savedAt: time(favorite?.savedAt, now),
  updatedAt: time(favorite?.updatedAt, time(favorite?.savedAt, now)),
  // This marker is sync metadata, not search result data. It is removed by
  // toRemoteFavorite before a definition is sent to GAS.
  localVersion: nonNegativeInteger(favorite?.localVersion),
});

export const normalizeState = (state) => ({
  items: (Array.isArray(state?.items) ? state.items : []).map((item) => normalizeFavorite(item)).filter((item) => item.id),
  // Do not truncate tombstones: losing an old delete can resurrect a favorite.
  tombstones: Object.fromEntries(Object.entries(state?.tombstones || {}).map(([id, value]) => [String(id), time(value)]).filter(([, value]) => value >= 0)),
  localVersion: nonNegativeInteger(state?.localVersion),
  pending: state?.pending === true,
});

export const normalizeLocalRecord = (record) => {
  const source = normalizeState(record?.state || record);
  return {
    state: { items: source.items, tombstones: source.tombstones },
    syncedRevision: nonNegativeInteger(record?.syncedRevision),
    localVersion: nonNegativeInteger(record?.localVersion, source.localVersion),
    pending: record?.pending === true || source.pending,
  };
};

export const nextLocalVersion = (record) => {
  const normalized = normalizeLocalRecord(record);
  return Math.max(normalized.localVersion, normalized.syncedRevision) + 1;
};

// ---------------------------------------------------------------- サーバーへ送る形
// User Properties receives only the favorite definition fields.
export const toRemoteFavorite = (favorite) => {
  const item = normalizeFavorite(favorite);
  return { id: item.id, name: item.name, query: item.query, savedAt: item.savedAt, updatedAt: item.updatedAt };
};

export const toRemoteState = (state) => {
  const normalized = normalizeState(state);
  return { items: normalized.items.map(toRemoteFavorite), tombstones: { ...normalized.tombstones } };
};

const sameRemoteState = (a, b) => JSON.stringify(toRemoteState(a)) === JSON.stringify(toRemoteState(b));

// ---------------------------------------------------------------- サーバーと一致したレコード
/** サーバーの revision と一致した（未保存の変更が無い）レコード。定義の未保存の印は外し、版はどの tombstone よりも進める。 */
const syncedRecord = (local, state, revision) => ({
  state: {
    items: state.items.map((item) => normalizeFavorite({ ...item, localVersion: 0 })).filter((item) => item.id),
    tombstones: normalizeState(state).tombstones,
  },
  syncedRevision: revision,
  localVersion: Math.max(
    local.localVersion,
    local.syncedRevision,
    nonNegativeInteger(revision),
    ...Object.values(state.tombstones).map((value) => nonNegativeInteger(value)),
  ),
  pending: false,
});

// サーバーから読んだ内容をそのままメモリ上のレコードにする（未保存の変更なし）。
export const recordFromRemote = (remote) =>
  syncedRecord({ localVersion: 0, syncedRevision: 0 }, normalizeState(remote?.state), nonNegativeInteger(remote?.revision));

/** 同期を始めた後にメモリ側が変わっていたら、同期の結果は適用せずやり直す。 */
export const applySyncedRecordIfCurrent = (currentRecord, synced, startedLocalVersion) => {
  const current = normalizeLocalRecord(currentRecord);
  if (current.localVersion !== startedLocalVersion) return { record: current, shouldRetry: true };
  return { record: normalizeLocalRecord(synced), shouldRetry: false };
};

// ---------------------------------------------------------------- 同期
/** サーバーの内容（remote）に、メモリ側の未保存の変更（追加・削除）を重ねる。同じ id は版の大きい方（追加か削除か）が勝つ。 */
const applyPendingLocalChanges = (localState, remote) => {
  const local = normalizeState(localState);
  const items = new Map(remote.items.map((item) => [item.id, item]));
  const tombstones = { ...remote.tombstones };
  const pendingItems = new Map(local.items.filter((item) => item.localVersion > 0).map((item) => [item.id, item]));
  const pendingTombstones = new Map(Object.entries(local.tombstones).filter(([, version]) => version > 0));
  const ids = new Set([...pendingItems.keys(), ...pendingTombstones.keys()]);
  ids.forEach((id) => {
    const item = pendingItems.get(id);
    const tombstone = Math.max(Number(tombstones[id]) || 0, Number(pendingTombstones.get(id)) || 0);
    tombstones[id] = tombstone;
    if (item && item.localVersion > tombstone) items.set(id, item);
    else items.delete(id);
  });
  return normalizeState({ items: [...items.values()], tombstones, localVersion: local.localVersion, pending: true });
};

/**
 * メモリ上のレコードをサーバーと同期し、同期後のレコードを返す。保存は revision の照合（CAS）で行い、
 * 競合（CONFLICT）したらサーバーの内容に未保存の変更を重ねてやり直す（maxAttempts 回まで）。
 * isActive() が false になったら CANCELLED の例外で打ち切る。
 */
export const syncFavoriteState = async (localRecord, { getRemote, saveRemote, maxAttempts = 3, isActive = () => true }) => {
  const assertActive = () => {
    if (!isActive()) throw cancelledError();
  };
  let local = normalizeLocalRecord(localRecord);
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    assertActive();
    const remote = await getRemote();
    assertActive();
    const remoteState = normalizeState(remote.state);
    let merged;
    if (!remote.initialized) {
      // Even an empty local record initializes the property, stabilizing future decisions.
      merged = local.state;
    } else if (!local.pending && remote.revision > local.syncedRevision) {
      // A newer initialized remote is authoritative over a clean local cache.
      return syncedRecord(local, remoteState, remote.revision);
    } else if (!local.pending && remote.revision < local.syncedRevision) {
      // The verified local state is newer; restore it with CAS instead of accepting rollback.
      merged = local.state;
    } else if (!local.pending && remote.revision === local.syncedRevision) {
      if (sameRemoteState(local.state, remoteState)) return syncedRecord(local, remoteState, remote.revision);
      throw Object.assign(new Error("favorite state differs at the same revision"), { code: "CORRUPT_STATE" });
    } else {
      merged = applyPendingLocalChanges(local.state, remoteState);
    }
    // 保存するものがサーバーと同じなら書かない。
    if (remote.initialized && sameRemoteState(merged, remoteState)) {
      return { ...syncedRecord(local, merged, remote.revision), initialized: true };
    }
    assertActive();
    let saved;
    try {
      saved = await saveRemote({ initialized: true, expectedInitialized: remote.initialized, sourceSyncedRevision: local.syncedRevision, schemaVersion: 1, state: toRemoteState(merged), revision: remote.revision });
    } catch (error) {
      assertActive();
      if (error?.code !== "CONFLICT" || !error.result?.state) throw error;
      local = { ...local, state: applyPendingLocalChanges(local.state, normalizeState(error.result.state)), pending: true, syncedRevision: nonNegativeInteger(error.result.revision, local.syncedRevision) };
      continue;
    }
    assertActive();
    return syncedRecord(local, merged, saved.revision);
  }
  throw new Error("favorite sync conflict");
};
