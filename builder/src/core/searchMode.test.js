import test from "node:test";
import assert from "node:assert/strict";
import { parseSearchMode, readStoredSearchMode, writeStoredSearchMode, SEARCH_MODE_STORAGE_KEY } from "./searchMode.js";

test("検索のモード: auto と button だけ受け付ける", () => {
  for (const [v, want] of [
    ["auto", "auto"], ["button", "button"],
    ["", null], ["Auto", null], ["manual", null], [null, null], [undefined, null], [1, null],
  ]) assert.equal(parseSearchMode(v), want, JSON.stringify(v));
});

test("検索のモードの保存: localStorage に覚え、無い・壊れた値・使えない localStorage は既定の auto", () => {
  const data = new Map();
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  assert.equal(readStoredSearchMode(storage), "auto");
  writeStoredSearchMode("button", storage);
  assert.equal(data.get(SEARCH_MODE_STORAGE_KEY), "button");
  assert.equal(readStoredSearchMode(storage), "button");
  data.set(SEARCH_MODE_STORAGE_KEY, "xyz");
  assert.equal(readStoredSearchMode(storage), "auto");
  const broken = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } };
  assert.equal(readStoredSearchMode(broken), "auto");
  writeStoredSearchMode("button", broken); // 例外にしない
});
