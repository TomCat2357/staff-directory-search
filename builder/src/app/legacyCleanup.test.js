import test from "node:test";
import assert from "node:assert/strict";
import { purgeLegacyDeviceData } from "./legacyCleanup.js";

test("起動時の掃除: 旧 IndexedDB と旧設定の localStorage を消す。失敗しても例外にしない", () => {
  const deleted = [], removed = [];
  purgeLegacyDeviceData({
    indexedDB: { deleteDatabase: (n) => deleted.push(n) },
    localStorage: { removeItem: (k) => removed.push(k) },
  });
  assert.deepEqual(deleted, ["AddressDB"]);
  assert.deepEqual(removed, ["AddressDB.memoryOnly", "AddressDB.noCacheMode"]);
  const boom = () => { throw new Error("denied"); };
  purgeLegacyDeviceData({ indexedDB: { deleteDatabase: boom }, localStorage: { removeItem: boom } });
  purgeLegacyDeviceData({ indexedDB: undefined, localStorage: undefined });
});
