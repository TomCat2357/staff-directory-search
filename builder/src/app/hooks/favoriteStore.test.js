// お気に入りの保持（favoriteStore）: メモリのみ・保存失敗時の再送と状態表示・他タブ通知での読み直し。
import test from "node:test";
import assert from "node:assert/strict";
import { createFavoriteStore, takeInjectedFavorites, describeFavoriteStatus, shouldWarnBeforeUnload, FAVORITE_CHANGED_MESSAGE } from "./favoriteStore.js";
import { applySyncedRecordIfCurrent } from "./favoriteSync.js";

// サーバー（UserProperties）の代わり。revision の CAS つき。
function createFakeServer(userId = "u1") {
  const server = {
    userId, initialized: false, revision: 0, state: { items: [], tombstones: {} },
    down: false, calls: [], saves: 0,
    async call(name, payload) {
      server.calls.push(name);
      if (server.down) throw Object.assign(new Error("offline"), { code: "TEMPORARY_ERROR" });
      if (name === "adbGetFavoriteSearches") {
        return { ok: true, userId, initialized: server.initialized, state: structuredClone(server.state), revision: server.revision };
      }
      if (payload.expectedInitialized !== server.initialized || payload.revision !== server.revision) {
        throw Object.assign(new Error("conflict"), { code: "CONFLICT", result: { userId, initialized: server.initialized, state: server.state, revision: server.revision } });
      }
      server.saves += 1;
      server.initialized = true;
      server.state = structuredClone(payload.state);
      server.revision = Math.max(server.revision, payload.sourceSyncedRevision) + 1;
      return { ok: true, userId, initialized: true, state: server.state, revision: server.revision };
    },
  };
  return server;
}

function createHarness(server, options = {}) {
  const timers = [];
  const channels = [];
  const hub = options.hub || new Map();
  const openChannel = (name) => {
    const ch = { name, onmessage: null, posted: [], closed: false,
      postMessage(data) { ch.posted.push(data); (hub.get(name) || []).filter((c) => c !== ch && !c.closed).forEach((c) => c.onmessage?.({ data })); },
      close() { ch.closed = true; } };
    hub.set(name, [...(hub.get(name) || []), ch]);
    channels.push(ch);
    return ch;
  };
  let seq = 0;
  const tag = options.tag || Math.random().toString(36).slice(2, 6);
  const store = createFavoriteStore({
    callApi: (n, p) => server.call(n, p), hasApi: options.hasApi ?? true, openChannel,
    ...(options.takeInitial ? { takeInitial: options.takeInitial } : {}),
    setTimer: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
    clearTimer: (t) => { if (t) t.cleared = true; },
    now: () => 1000, newId: () => `id${tag}${++seq}`,
  });
  const fireTimer = async () => { const t = timers.find((x) => !x.cleared && !x.fired); t.fired = true; t.fn(); await settle(); return t; };
  return { store, timers, channels, hub, fireTimer };
}
const settle = async () => { for (let i = 0; i < 30; i += 1) await new Promise((r) => setImmediate(r)); };

test("起動時にサーバーから読み、変更はサーバーへ保存する（revision つき）", async () => {
  const server = createFakeServer();
  server.initialized = true; server.revision = 4;
  server.state = { items: [{ id: "x", name: "既存", query: "総務", savedAt: 1, updatedAt: 1 }], tombstones: {} };
  const { store } = createHarness(server);
  store.start(); await settle();
  assert.equal(store.getState().loaded, true);
  assert.deepEqual(store.getState().favorites.map((f) => f.id), ["x"]);
  assert.equal(store.addFavorite({ name: "新", query: "人事" }), true);
  assert.equal(store.getState().pending, true);
  await settle();
  assert.equal(store.getState().pending, false);
  assert.equal(store.getState().syncStatus, "synced");
  assert.equal(server.revision, 5);
  assert.deepEqual(server.state.items.map((f) => f.name), ["既存", "新"]);
  assert.equal(store.removeFavorite("x"), true); await settle();
  assert.deepEqual(server.state.items.length, 1);
  store.stop();
});

test("お気に入りはメモリのみ: IndexedDB・localStorage・sessionStorage を一切使わない", async () => {
  const touched = [];
  const trap = (name) => new Proxy({}, { get: (_, key) => { touched.push(`${name}.${String(key)}`); return () => { throw new Error("no"); }; } });
  const saved = { indexedDB: globalThis.indexedDB, localStorage: globalThis.localStorage, sessionStorage: globalThis.sessionStorage };
  Object.defineProperty(globalThis, "indexedDB", { value: trap("indexedDB"), configurable: true, writable: true });
  Object.defineProperty(globalThis, "localStorage", { value: trap("localStorage"), configurable: true, writable: true });
  Object.defineProperty(globalThis, "sessionStorage", { value: trap("sessionStorage"), configurable: true, writable: true });
  try {
    const server = createFakeServer();
    const { store } = createHarness(server);
    store.start(); await settle();
    store.addFavorite({ name: "a", query: "q" }); await settle();
    store.removeFavorite(store.getState().favorites[0].id); await settle();
    store.stop();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete globalThis[k]; else Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
    }
  }
  assert.deepEqual(touched, []);
});

test("保存に失敗したら再送し、状態表示が 保存中 → 失敗 → 保存済み と変わる", async () => {
  const server = createFakeServer();
  const { store, timers, fireTimer } = createHarness(server);
  store.start(); await settle();
  server.down = true;
  store.addFavorite({ name: "a", query: "q" });
  assert.equal(describeFavoriteStatus(store.getState()).kind, "saving");
  await settle();
  let view = describeFavoriteStatus(store.getState());
  assert.equal(view.kind, "failed");
  assert.equal(view.canRetry, true);
  assert.equal(store.getState().pending, true);
  assert.equal(shouldWarnBeforeUnload(store.getState()), true); // 未保存のまま閉じようとすると警告
  assert.equal(timers.at(-1).ms, 1000); // 再送の最初の間隔
  await fireTimer(); // 再送（まだ失敗）
  assert.equal(describeFavoriteStatus(store.getState()).kind, "failed");
  assert.equal(timers.at(-1).ms, 5000);
  server.down = false;
  await fireTimer(); // 再送（成功）
  view = describeFavoriteStatus(store.getState());
  assert.equal(view.kind, "saved");
  assert.equal(shouldWarnBeforeUnload(store.getState()), false);
  assert.deepEqual(server.state.items.map((f) => f.name), ["a"]);
  store.stop();
});

test("再送の回数を使い切っても未保存のまま残り、手動の再試行（retry）で再送できる", async () => {
  const server = createFakeServer();
  const { store, timers, fireTimer } = createHarness(server);
  store.start(); await settle();
  server.down = true;
  store.addFavorite({ name: "a", query: "q" }); await settle();
  for (let i = 0; i < 3; i += 1) await fireTimer();
  assert.equal(timers.filter((t) => !t.cleared && !t.fired).length, 0);
  assert.equal(store.getState().pending, true);
  assert.equal(describeFavoriteStatus(store.getState()).kind, "failed");
  server.down = false;
  store.retry(); await settle();
  assert.equal(store.getState().pending, false);
  assert.equal(server.state.items.length, 1);
  store.stop();
});

test("サーバーにつながらないときは「お気に入りが使えない」。登録できず、回復すれば読める", async () => {
  const server = createFakeServer();
  server.down = true;
  const { store, fireTimer } = createHarness(server);
  store.start(); await settle();
  const view = describeFavoriteStatus(store.getState());
  assert.equal(view.kind, "unavailable");
  assert.match(view.message, /お気に入りが使えません/);
  assert.equal(store.getState().loaded, false);
  assert.equal(store.addFavorite({ name: "a", query: "q" }), false);
  assert.equal(shouldWarnBeforeUnload(store.getState()), false);
  server.down = false;
  await fireTimer();
  assert.equal(store.getState().loaded, true);
  assert.equal(describeFavoriteStatus(store.getState()).kind, "none");
  store.stop();
});

test("他タブからの通知を受けたら、サーバーから読み直す（通知の中身は使わない）", async () => {
  const server = createFakeServer();
  const hub = new Map();
  const a = createHarness(server, { hub });
  const b = createHarness(server, { hub });
  a.store.start(); b.store.start(); await settle();
  assert.equal(a.channels[0].name, "AddressDB:favorites:u1");
  a.store.addFavorite({ name: "A タブで登録", query: "q" }); await settle();
  assert.deepEqual(a.channels[0].posted, [FAVORITE_CHANGED_MESSAGE]); // 保存できてから「変更があった」と通知
  assert.deepEqual(Object.keys(a.channels[0].posted[0]), ["type"]); // お気に入りの中身は運ばない
  assert.deepEqual(b.store.getState().favorites.map((f) => f.name), ["A タブで登録"]); // B はサーバーから読み直した
  assert.equal(describeFavoriteStatus(b.store.getState()).kind, "none"); // 読み直しは「保存中」表示にならない
  // 偽の通知（サーバーに無い内容）を受けても、サーバーの内容が正
  const before = server.calls.length;
  b.channels[0].onmessage({ data: { type: "favorite-state-changed", record: { favorites: ["偽"] } } }); await settle();
  assert.ok(server.calls.length > before);
  assert.deepEqual(b.store.getState().favorites.map((f) => f.name), ["A タブで登録"]);
  a.store.stop(); b.store.stop();
});

test("自分が未保存の間に届いた通知は、保存が終わってから読み直す", async () => {
  const server = createFakeServer();
  const { store, channels } = createHarness(server);
  store.start(); await settle();
  server.down = true;
  store.addFavorite({ name: "手元", query: "q" }); await settle();
  channels[0].onmessage({ data: { type: "favorite-state-changed" } }); await settle();
  assert.equal(store.getState().pending, true); // 未保存の手元の変更を読み直しで消さない
  assert.deepEqual(store.getState().favorites.map((f) => f.name), ["手元"]);
  server.down = false;
  store.retry(); await settle();
  assert.equal(store.getState().pending, false);
  assert.deepEqual(server.state.items.map((f) => f.name), ["手元"]);
  store.stop();
});

test("競合（他タブが先に保存）しても、読み直して両方の変更を残す", async () => {
  const server = createFakeServer();
  const hub = new Map();
  const a = createHarness(server, { hub });
  const b = createHarness(server, { hub });
  a.store.start(); b.store.start(); await settle();
  // B の通知を受け取れないようにして、古い revision のまま保存させる
  b.channels[0].onmessage = null;
  a.store.addFavorite({ name: "A", query: "a" }); await settle();
  b.store.addFavorite({ name: "B", query: "b" }); await settle();
  assert.deepEqual(server.state.items.map((f) => f.name).sort(), ["A", "B"]);
  a.store.stop(); b.store.stop();
});

test("同期中に届いた古い結果は適用せず再試行する", () => {
  const stale = applySyncedRecordIfCurrent({ state: { items: [], tombstones: {} }, localVersion: 2, syncedRevision: 1, pending: true }, { state: { items: [], tombstones: {} }, localVersion: 1, syncedRevision: 2, pending: false }, 1);
  assert.equal(stale.shouldRetry, true);
  assert.equal(stale.record.localVersion, 2);
});

test("上限（10 件）で登録を断る。stop 後は channel を閉じる", async () => {
  const server = createFakeServer();
  const { store, channels } = createHarness(server);
  store.start(); await settle();
  for (let i = 0; i < 10; i += 1) assert.equal(store.addFavorite({ name: `n${i}`, query: "q" }), true);
  assert.equal(store.addFavorite({ name: "11", query: "q" }), false);
  await settle();
  store.stop();
  assert.equal(channels[0].closed, true);
});

test("GAS が無い開発環境ではメモリだけで動き、サーバー保存も未保存の印も無い", async () => {
  const server = createFakeServer();
  const { store, channels } = createHarness(server, { hasApi: false });
  store.start(); await settle();
  assert.equal(store.addFavorite({ name: "a", query: "q" }), true);
  assert.equal(store.getState().pending, false);
  assert.equal(store.getState().favorites.length, 1);
  assert.deepEqual(server.calls, []);
  assert.equal(channels.length, 0);
  store.stop();
});

// ---------------------------------------------------------------- doGet が差し込んだ起動時の値
const injectedOf = (server, patch = {}) => ({ ok: true, userId: server.userId, initialized: server.initialized, schemaVersion: 1, state: structuredClone(server.state), revision: server.revision, ...patch });
const fav = (id, name) => ({ id, name, query: "q", savedAt: 1, updatedAt: 1 });

test("差し込み値があれば起動時に adbGetFavoriteSearches を呼ばず、それを初期状態にする", async () => {
  const server = createFakeServer();
  server.initialized = true; server.revision = 4; server.state = { items: [fav("x", "既存")], tombstones: {} };
  let taken = 0;
  const { store, channels } = createHarness(server, { takeInitial: () => { taken += 1; return injectedOf(server); } });
  store.start(); await settle();
  assert.equal(taken, 1);
  assert.deepEqual(server.calls, []);
  assert.equal(store.getState().loaded, true);
  assert.deepEqual(store.getState().favorites.map((f) => f.id), ["x"]);
  assert.equal(channels[0].name, "AddressDB:favorites:u1");
  store.addFavorite({ name: "新", query: "人事" }); await settle(); // 保存は revision つきで従来どおり
  assert.equal(server.revision, 5);
  assert.deepEqual(server.state.items.map((f) => f.name), ["既存", "新"]);
  store.stop();
});

test("差し込み値が無い・null・形が不正なら RPC で読む", async () => {
  const bad = [undefined, null, "x", {}, { ok: false, userId: "u1" }, { ok: true, userId: "", initialized: true, revision: 1, state: { items: [], tombstones: {} } },
    { ok: true, userId: "u1", initialized: true, revision: -1, state: { items: [], tombstones: {} } },
    { ok: true, userId: "u1", initialized: true, revision: 1, state: { items: "no", tombstones: {} } },
    { ok: true, userId: "u1", initialized: true, revision: 1, state: { items: [], tombstones: [] } },
    { ok: true, userId: "u1", revision: 1, state: { items: [], tombstones: {} } }];
  for (const value of bad) {
    const server = createFakeServer();
    server.initialized = true; server.revision = 2; server.state = { items: [fav("s", "サーバー")], tombstones: {} };
    const { store } = createHarness(server, { takeInitial: () => value });
    store.start(); await settle();
    assert.deepEqual(server.calls, ["adbGetFavoriteSearches"], JSON.stringify(value));
    assert.deepEqual(store.getState().favorites.map((f) => f.id), ["s"]);
    store.stop();
  }
  const server = createFakeServer();
  const { store } = createHarness(server, { takeInitial: () => { throw new Error("boom"); } });
  store.start(); await settle();
  assert.deepEqual(server.calls, ["adbGetFavoriteSearches"]);
  store.stop();
});

test("注入値の取り出しは 1 回で参照が消える", () => {
  const win = { __ADB_FAVORITES__: { ok: true } };
  assert.deepEqual(takeInjectedFavorites(win), { ok: true });
  assert.equal("__ADB_FAVORITES__" in win, false);
  assert.equal(takeInjectedFavorites(win), null);
  assert.equal(takeInjectedFavorites(null), null);
});

test("差し込み値が古くても、保存は revision の照合で競合になり、サーバーを古い内容で上書きしない", async () => {
  const server = createFakeServer();
  server.initialized = true; server.revision = 1; server.state = { items: [fav("a", "A")], tombstones: {} };
  const stale = injectedOf(server); // この後、他の端末がサーバーを更新する
  server.revision = 2; server.state = { items: [fav("a", "A"), fav("b", "他端末")], tombstones: {} };
  const { store } = createHarness(server, { takeInitial: () => stale });
  store.start(); await settle();
  assert.deepEqual(store.getState().favorites.map((f) => f.id), ["a"]); // 起動直後は古い表示
  store.addFavorite({ name: "手元", query: "q" }); await settle();
  assert.ok(server.calls.includes("adbSaveFavoriteSearches"));
  assert.deepEqual(server.state.items.map((f) => f.name).sort(), ["A", "他端末", "手元"]); // 他端末の分を消さない
  assert.equal(store.getState().pending, false);
  assert.deepEqual(store.getState().favorites.map((f) => f.name).sort(), ["A", "他端末", "手元"]);
  store.stop();
});

test("注入値で起動しても、他タブの通知を受けたら RPC で読み直す（注入値は再利用しない）", async () => {
  const server = createFakeServer();
  let taken = 0;
  const { store, channels } = createHarness(server, { takeInitial: () => { taken += 1; return taken === 1 ? injectedOf(server) : null; } });
  store.start(); await settle();
  assert.deepEqual(server.calls, []);
  server.initialized = true; server.revision = 3; server.state = { items: [fav("z", "他タブ")], tombstones: {} };
  channels[0].onmessage({ data: FAVORITE_CHANGED_MESSAGE }); await settle();
  assert.deepEqual(server.calls, ["adbGetFavoriteSearches"]);
  assert.deepEqual(store.getState().favorites.map((f) => f.name), ["他タブ"]);
  store.stop();
});

test("注入値で起動した後の再試行（retry）・再起動後の読み込みは RPC を使う", async () => {
  const server = createFakeServer();
  let first = true;
  const { store } = createHarness(server, { takeInitial: () => { if (!first) return null; first = false; return injectedOf(server); } });
  store.start(); await settle();
  store.stop(); store.start(); await settle(); // 2 回目の起動には注入値が無い
  assert.deepEqual(server.calls, ["adbGetFavoriteSearches"]);
  store.stop();
});
