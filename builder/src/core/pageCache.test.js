import test from "node:test";
import assert from "node:assert/strict";
import { createPageCache, sortKeyOf } from "./pageCache.js";

const row = (i) => ({ email: `s${i}@x` });
const resp = (offset, n, { total = 120, available = 50, generation = "g1" } = {}) =>
  ({ ok: true, total, available, offset, generation, rows: Array.from({ length: n }, (_, k) => row(offset + k)) });

test("sortKeyOf: 並べ替えなしは空、あれば 列:向き", () => {
  assert.equal(sortKeyOf(null), "");
  assert.equal(sortKeyOf({ key: null, dir: "asc" }), "");
  assert.equal(sortKeyOf({ key: "name", dir: "desc" }), "name:desc");
});

test("最初は何も知らないのでページ全体を取りに行く。受け取ったページは取りに行かない", () => {
  const c = createPageCache();
  assert.deepEqual(c.missingRange("", 0, 10), { offset: 0, limit: 10 });
  c.store("", resp(0, 10));
  assert.equal(c.missingRange("", 0, 10), null);
  assert.deepEqual(c.rowsFor("", 0, 10).map((r) => r.email), Array.from({ length: 10 }, (_, i) => `s${i}@x`));
  assert.deepEqual(c.info(), { total: 120, available: 50 });
  assert.deepEqual(c.missingRange("", 10, 10), { offset: 10, limit: 10 });
});

test("表示件数を変えたら足りない分だけ取りに行く。範囲は見られる人数（available）まで", () => {
  const c = createPageCache();
  c.store("", resp(0, 10));
  assert.deepEqual(c.missingRange("", 0, 20), { offset: 10, limit: 10 }, "先頭 10 件は持っている");
  c.store("", resp(20, 10));
  assert.deepEqual(c.missingRange("", 0, 50), { offset: 10, limit: 40 }, "最初の欠けから最後の欠けまで");
  assert.deepEqual(c.missingRange("", 40, 20), { offset: 40, limit: 10 }, "50 件より後は取らない");
  assert.equal(c.missingRange("", 50, 10), null, "範囲外のページは取らない");
});

test("並べ替えごとに別に覚える。読み込んだ全員は重複なしで返す", () => {
  const c = createPageCache();
  c.store("", resp(0, 10));
  assert.deepEqual(c.missingRange("name:asc", 0, 10), { offset: 0, limit: 10 });
  c.store("name:asc", { ...resp(0, 10), rows: [row(3), row(40), ...Array.from({ length: 8 }, (_, k) => row(41 + k))] });
  assert.equal(c.allRows().length, 19);
});

test("名簿の世代（generation）が変わったら、受け取り済みのページを捨てる", () => {
  const c = createPageCache();
  c.store("", resp(0, 10));
  c.store("name:asc", resp(0, 10));
  c.store("", resp(10, 10, { generation: "g2" }));
  assert.deepEqual(c.missingRange("", 0, 10), { offset: 0, limit: 10 }, "前の世代の 1 ページ目は捨てた");
  assert.equal(c.missingRange("", 10, 10), null);
  assert.deepEqual(c.missingRange("name:asc", 0, 10), { offset: 0, limit: 10 });
  assert.equal(c.allRows().length, 10);
});

test("reset で全部忘れる", () => {
  const c = createPageCache();
  c.store("", resp(0, 10));
  c.reset();
  assert.equal(c.info(), null);
  assert.deepEqual(c.missingRange("", 0, 10), { offset: 0, limit: 10 });
});
