import test from "node:test";
import assert from "node:assert/strict";
import { parsePageSize, readStoredPageSize, writeStoredPageSize, PAGE_SIZE_STORAGE_KEY } from "./pageSize.js";

test("表示件数: 1〜100 の整数だけ受け付ける", () => {
  for (const [v, want] of [
    ["1", 1], ["50", 50], ["100", 100], [" 30 ", 30], ["１２", 12], ["007", 7], [100, 100],
    ["0", null], ["101", null], ["", null], ["  ", null], ["1.5", null], ["-1", null], ["1e2", null], ["abc", null], ["12a", null],
    [0, null], [101, null], [1.5, null], [NaN, null], [undefined, null], [null, null],
  ]) assert.equal(parsePageSize(v), want, JSON.stringify(v));
});

test("表示件数の保存: localStorage に覚え、無い・壊れた値・使えない localStorage は既定の 50", () => {
  const data = new Map();
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  assert.equal(readStoredPageSize(storage), 50);
  writeStoredPageSize(20, storage);
  assert.equal(data.get(PAGE_SIZE_STORAGE_KEY), "20");
  assert.equal(readStoredPageSize(storage), 20);
  data.set(PAGE_SIZE_STORAGE_KEY, "9999");
  assert.equal(readStoredPageSize(storage), 50);
  const broken = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } };
  assert.equal(readStoredPageSize(broken), 50);
  writeStoredPageSize(20, broken); // 例外にしない
});
