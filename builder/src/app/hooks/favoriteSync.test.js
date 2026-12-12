import test from "node:test";
import assert from "node:assert/strict";
import { applySyncedRecordIfCurrent, nextLocalVersion, normalizeFavorite, normalizeLocalRecord, recordFromRemote, syncFavoriteState, toRemoteState } from "./favoriteSync.js";
import { favoriteChannelName, isFavoriteStateChangedMessage, canRetryFavoriteSync, getFavoriteSyncRetryDelay } from "./favoriteStore.js";

const favorite = (id, updatedAt) => ({ id, name: id, query: id, savedAt: updatedAt, updatedAt });

test("remote DTO excludes rows", () => {
  const state = { items: [{ ...favorite("a", 10), rows: [{ email: "stale" }], hasSnapshot: true }], tombstones: { a: 10 } };
  assert.deepEqual(toRemoteState(state), { items: [{ id: "a", name: "a", query: "a", savedAt: 10, updatedAt: 10 }], tombstones: { a: 10 } });
});
test("normalization strips result rows and snapshot markers", () => {
  const normalized = normalizeFavorite({ ...favorite("a", 1), rows: [{ email: "local" }], hasSnapshot: true, resultCount: 99 });
  assert.deepEqual(normalized, { id: "a", name: "a", query: "a", savedAt: 1, updatedAt: 1, localVersion: 0 });
});
test("save payload never contains rows", async () => {
  let payload;
  await syncFavoriteState({ items: [favorite("a", 10)], tombstones: {} }, { getRemote: async () => ({ state: { items: [], tombstones: {} }, revision: 0 }), saveRemote: async (value) => { payload = value; return { revision: 1 }; } });
  assert.equal(Object.hasOwn(payload.state.items[0], "rows"), false);
});
test("cancelled sync does not continue into a remote save", async () => {
  let active = true;
  let saves = 0;
  await assert.rejects(() => syncFavoriteState({ state: { items: [], tombstones: {} }, pending: false }, {
    isActive: () => active,
    getRemote: async () => {
      active = false;
      return { initialized: false, revision: 0, state: { items: [], tombstones: {} } };
    },
    saveRemote: async () => { saves += 1; return { revision: 1 }; },
  }), (error) => error.code === "CANCELLED");
  assert.equal(saves, 0);
});
test("initialized remote revision wins over a clean stale local cache", async () => {
  let saves = 0;
  const result = await syncFavoriteState({ items: [favorite("old", 10)], tombstones: {}, revision: 1, pending: false }, {
    getRemote: async () => ({ initialized: true, revision: 2, state: { items: [], tombstones: { old: 20 } } }),
    saveRemote: async () => { saves += 1; return { revision: 3 }; },
  });
  assert.equal(saves, 0);
  assert.equal(result.state.items.length, 0);
  assert.equal(result.syncedRevision, 2);
});
test("normal local add is reapplied to initialized empty remote", async () => {
  let payload;
  const result = await syncFavoriteState({ state: { items: [{ ...favorite("new", 1), localVersion: 1 }], tombstones: {} }, syncedRevision: 0, localVersion: 1, pending: true }, {
    getRemote: async () => ({ initialized: true, revision: 4, state: { items: [], tombstones: {} } }),
    saveRemote: async (value) => { payload = value; return { revision: 5 }; },
  });
  assert.equal(payload.state.items[0].id, "new");
  assert.equal(result.syncedRevision, 5);
});
test("newer verified local state is restored with CAS", async () => {
  let payload;
  const result = await syncFavoriteState({ state: { items: [favorite("local", 1)], tombstones: {} }, syncedRevision: 3, localVersion: 0, pending: false }, {
    getRemote: async () => ({ initialized: true, revision: 2, state: { items: [], tombstones: {} } }),
    saveRemote: async (value) => { payload = value; return { revision: 4 }; },
  });
  assert.equal(payload.revision, 2);
  assert.deepEqual(result.state.items.map((item) => item.id), ["local"]);
});
test("source synced revision prevents revision rollback", async () => {
  let payload;
  const result = await syncFavoriteState({ state: { items: [favorite("local", 1)], tombstones: {} }, syncedRevision: 100, localVersion: 0, pending: false }, {
    getRemote: async () => ({ initialized: true, revision: 2, state: { items: [], tombstones: {} } }),
    saveRemote: async (value) => { payload = value; return { revision: 101 }; },
  });
  assert.equal(payload.sourceSyncedRevision, 100);
  assert.equal(result.syncedRevision, 101);
});
test("tombstone and pending item use the same localVersion scale", async () => {
  const deleted = await syncFavoriteState({ state: { items: [{ ...favorite("same", 999), localVersion: 3 }], tombstones: { same: 5 } }, syncedRevision: 5, localVersion: 5, pending: true }, {
    getRemote: async () => ({ initialized: true, revision: 5, state: { items: [], tombstones: { same: 5 } } }), saveRemote: async () => ({ revision: 6 }),
  });
  assert.equal(deleted.state.items.length, 0);
  const added = await syncFavoriteState({ state: { items: [{ ...favorite("same", 999), localVersion: 6 }], tombstones: { same: 5 } }, syncedRevision: 5, localVersion: 6, pending: true }, {
    getRemote: async () => ({ initialized: true, revision: 5, state: { items: [], tombstones: { same: 5 } } }), saveRemote: async () => ({ revision: 6 }),
  });
  assert.equal(added.state.items[0].id, "same");
});
test("next local version is above imported synced revision", () => assert.equal(nextLocalVersion({ localVersion: 2, syncedRevision: 100, state: { items: [], tombstones: {} } }), 101));
test("remote tombstones also advance the next local version after import", async () => {
  const result = await syncFavoriteState({ state: { items: [], tombstones: {} }, syncedRevision: 0, localVersion: 0, pending: false }, {
    getRemote: async () => ({ initialized: true, revision: 2, state: { items: [], tombstones: { old: 100 } } }),
    saveRemote: async () => ({ revision: 3 }),
  });
  assert.equal(nextLocalVersion(result), 101);
});
test("same revision with different content is corrupt", async () => {
  await assert.rejects(() => syncFavoriteState({ state: { items: [favorite("local", 1)], tombstones: {} }, syncedRevision: 2, localVersion: 0, pending: false }, {
    getRemote: async () => ({ initialized: true, revision: 2, state: { items: [], tombstones: {} } }),
    saveRemote: async () => ({ revision: 3 }),
  }), (error) => error.code === "CORRUPT_STATE");
});
test("uninitialized remote is initialized even when local is empty", async () => {
  let payload;
  const result = await syncFavoriteState({ state: { items: [], tombstones: {} }, syncedRevision: 0, localVersion: 0, pending: false }, {
    getRemote: async () => ({ initialized: false, revision: 0, state: { items: [], tombstones: {} } }),
    saveRemote: async (value) => { payload = value; return { revision: 1 }; },
  });
  assert.equal(payload.initialized, true);
  assert.equal(payload.expectedInitialized, false);
  assert.deepEqual(payload.state, { items: [], tombstones: {} });
  assert.equal(result.syncedRevision, 1);
});
test("conflict refetches and retries", async () => {
  let saves = 0;
  const result = await syncFavoriteState({ state: { items: [{ ...favorite("a", 20), localVersion: 1 }], tombstones: {} }, syncedRevision: 0, localVersion: 1, pending: true }, { getRemote: async () => ({ initialized: true, state: saves ? { items: [favorite("b", 30)], tombstones: {} } : { items: [], tombstones: {} }, revision: saves }), saveRemote: async () => { saves += 1; if (saves === 1) { const error = new Error("conflict"); error.code = "CONFLICT"; error.result = { initialized: true, revision: 1, state: { items: [favorite("b", 30)], tombstones: {} } }; throw error; } return { revision: 2 }; } });
  assert.deepEqual(result.state.items.map((item) => item.id).sort(), ["a", "b"]);
});

const remoteFavorite = (id, query = id) => ({ id, name: id, query, savedAt: 10, updatedAt: 10 });

test("synced definitions never carry result rows or a refresh queue", () => {
  const synced = applySyncedRecordIfCurrent(
    { state: { items: [], tombstones: {} }, localVersion: 0, syncedRevision: 0, pending: false },
    { state: { items: [remoteFavorite("remote")], tombstones: {} }, localVersion: 1, syncedRevision: 1, pending: false },
    0,
  );
  assert.deepEqual(synced.record.state.items, [{ ...remoteFavorite("remote"), localVersion: 0 }]);
  assert.equal(Object.hasOwn(synced.record.state.items[0], "rows"), false);
  assert.equal(Object.hasOwn(synced.record, "snapshotRefreshIds"), false);
});

test("channel carries only a change notice, named per user", () => {
  assert.equal(favoriteChannelName("u1"), "AddressDB:favorites:u1");
  assert.equal(isFavoriteStateChangedMessage({ data: { type: "favorite-state-changed" } }), true);
  assert.equal(isFavoriteStateChangedMessage({ data: { type: "favorite-state", record: { stale: true } } }), false);
  assert.equal(isFavoriteStateChangedMessage({ data: { type: "other" } }), false);
});

test("a record read from the server has no unsaved marks and a version above every tombstone", () => {
  const record = recordFromRemote({ state: { items: [{ ...favorite("a", 1), localVersion: 9 }], tombstones: { b: 40 } }, revision: 7 });
  assert.equal(record.pending, false);
  assert.equal(record.syncedRevision, 7);
  assert.equal(record.state.items[0].localVersion, 0);
  assert.equal(nextLocalVersion(record), 41);
});

test("temporary sync errors get bounded backoff retries", () => {
  assert.equal(canRetryFavoriteSync("temporary-error", 0), true);
  assert.equal(getFavoriteSyncRetryDelay(0), 1000);
  assert.equal(getFavoriteSyncRetryDelay(2) > getFavoriteSyncRetryDelay(1), true);
  assert.equal(canRetryFavoriteSync("temporary-error", 3), false);
  assert.equal(canRetryFavoriteSync("permanent-error", 0), false);
});
