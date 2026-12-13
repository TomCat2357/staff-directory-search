import test from "node:test";
import assert from "node:assert/strict";
import { normalizeLimits, getLimits, DEFAULT_LIMITS } from "./limits.js";
import { parsePageSize, readStoredPageSize, PAGE_SIZE_STORAGE_KEY } from "./pageSize.js";
import { parseSearchDelay, readStoredSearchDelay, SEARCH_DELAY_STORAGE_KEY } from "./searchDelay.js";

const plain = (v) => JSON.parse(JSON.stringify(v));
const DEF = { maxRows: 50, pageSizeOptions: [10, 15, 20, 50], defaultPageSize: 50, searchDelayMaxMs: 5000, searchDelayDefaultMs: 800 };

test("上限: 差し込みが無い（開発環境・node）なら既定値（今の値のまま）", () => {
  assert.deepEqual(plain(DEFAULT_LIMITS), DEF);
  assert.deepEqual(plain(getLimits()), DEF);
  for (const raw of [null, undefined, "x", 1, {}]) assert.deepEqual(plain(normalizeLimits(raw)), DEF, JSON.stringify(raw));
});

test("上限: 差し込まれた値を使い、崩れている項目だけ既定値に戻す", () => {
  assert.deepEqual(plain(normalizeLimits({ maxRows: 100, pageSizeOptions: [25, 100, 50, 25], defaultPageSize: 25, searchDelayMaxMs: 10000, searchDelayDefaultMs: 300 })),
    { maxRows: 100, pageSizeOptions: [25, 50, 100], defaultPageSize: 25, searchDelayMaxMs: 10000, searchDelayDefaultMs: 300 });
  assert.deepEqual(plain(normalizeLimits({ maxRows: "100", pageSizeOptions: [10, "x"], defaultPageSize: 7, searchDelayMaxMs: -1, searchDelayDefaultMs: 1.5 })), DEF);
  // 1 回の人数より大きい選択肢は除く。既定の表示件数が選択肢に無ければ 50、それも無ければ最大
  assert.deepEqual(plain(normalizeLimits({ maxRows: 20, pageSizeOptions: [10, 15, 20, 50] })).pageSizeOptions, [10, 15, 20]);
  assert.equal(normalizeLimits({ maxRows: 20 }).defaultPageSize, 20);
  assert.deepEqual(plain(normalizeLimits({ maxRows: 5 })).pageSizeOptions, [5]);
  assert.deepEqual(plain(normalizeLimits({ maxRows: 30, pageSizeOptions: [10, 20, 50, 100], defaultPageSize: 100 })).pageSizeOptions, [10, 20, 30], "超える値は 1 回の人数にそろえて 1 つに");
  assert.equal(normalizeLimits({ maxRows: 30, pageSizeOptions: [10, 100], defaultPageSize: 100 }).defaultPageSize, 30);
  // 1 回の人数・選択肢に上限は無い
  assert.deepEqual(plain(normalizeLimits({ maxRows: 5000, pageSizeOptions: [500, 5000], defaultPageSize: 5000 })),
    { ...DEF, maxRows: 5000, pageSizeOptions: [500, 5000], defaultPageSize: 5000 });
  // 遅延の既定が最大を超えるなら最大
  assert.equal(normalizeLimits({ searchDelayMaxMs: 500 }).searchDelayDefaultMs, 500);
});

test("表示件数・遅延の検証は上限に従う（保存値が選択肢・最大から外れたら既定）", () => {
  const limits = normalizeLimits({ maxRows: 100, pageSizeOptions: [25, 100], defaultPageSize: 100, searchDelayMaxMs: 10000, searchDelayDefaultMs: 2000 });
  assert.equal(parsePageSize("100", limits), 100);
  assert.equal(parsePageSize("50", limits), null);
  const data = new Map();
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  assert.equal(readStoredPageSize(storage, limits), 100);
  data.set(PAGE_SIZE_STORAGE_KEY, "50");
  assert.equal(readStoredPageSize(storage, limits), 100);
  data.set(PAGE_SIZE_STORAGE_KEY, "25");
  assert.equal(readStoredPageSize(storage, limits), 25);
  assert.equal(parseSearchDelay("8000", limits), 8000);
  assert.equal(parseSearchDelay(10001, limits), null);
  assert.equal(readStoredSearchDelay(storage, limits), 2000);
  data.set(SEARCH_DELAY_STORAGE_KEY, "9000");
  assert.equal(readStoredSearchDelay(storage, limits), 9000);
  const small = normalizeLimits({ searchDelayMaxMs: 1000 });
  assert.equal(readStoredSearchDelay(storage, small), 800, "最大を超えた保存値は既定に戻す");
});
