import test from "node:test";
import assert from "node:assert/strict";
import { parsePageSize, readStoredPageSize, writeStoredPageSize, PAGE_SIZE_STORAGE_KEY } from "./pageSize.js";

test("表示件数: 選択肢（10・15・20・50）だけ受け付ける", () => {
  for (const [v, want] of [
    ["10", 10], ["15", 15], ["20", 20], ["50", 50], [15, 15], ["100", null],
    ["1", null], ["30", null], ["0", null], ["101", null], ["", null], [" 20 ", null], ["1e1", null], ["20.0", null], ["abc", null],
    [30, null], [10.5, null], [NaN, null], [undefined, null], [null, null],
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
  data.set(PAGE_SIZE_STORAGE_KEY, "100"); // 以前の版の選択肢（1 回の検索が最大 50 人になったので外した）
  assert.equal(readStoredPageSize(storage), 50);
  data.set(PAGE_SIZE_STORAGE_KEY, "30"); // 以前の版の自由入力の値
  assert.equal(readStoredPageSize(storage), 50);
  const broken = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } };
  assert.equal(readStoredPageSize(broken), 50);
  writeStoredPageSize(20, broken); // 例外にしない
});
