import test from "node:test";
import assert from "node:assert/strict";
import { parseSearchDelay, readStoredSearchDelay, writeStoredSearchDelay, SEARCH_DELAY_STORAGE_KEY } from "./searchDelay.js";

test("検索の遅延: 0〜5000 の整数だけ受け付ける", () => {
  for (const [v, want] of [
    ["0", 0], ["800", 800], ["5000", 5000], [" 300 ", 300], ["１００", 100], [0, 0], [5000, 5000],
    ["5001", null], ["-1", null], ["", null], ["1.5", null], ["abc", null], [5001, null], [-1, null], [1.5, null], [NaN, null], [undefined, null], [null, null],
  ]) assert.equal(parseSearchDelay(v), want, JSON.stringify(v));
});

test("検索の遅延の保存: localStorage に覚え、無い・壊れた値・使えない localStorage は既定の 800", () => {
  const data = new Map();
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  assert.equal(readStoredSearchDelay(storage), 800);
  writeStoredSearchDelay(0, storage);
  assert.equal(data.get(SEARCH_DELAY_STORAGE_KEY), "0");
  assert.equal(readStoredSearchDelay(storage), 0);
  data.set(SEARCH_DELAY_STORAGE_KEY, "99999");
  assert.equal(readStoredSearchDelay(storage), 800);
  const broken = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } };
  assert.equal(readStoredSearchDelay(broken), 800);
  writeStoredSearchDelay(300, broken); // 例外にしない
});
