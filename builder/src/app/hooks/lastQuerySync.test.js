import test from "node:test";
import assert from "node:assert/strict";
import { createLastQuerySaver } from "./lastQuerySync.js";

// 手で進める偽のタイマー。
function fakeTimers() {
  let next = 1; const pending = new Map();
  return { setTimer: (fn) => { const id = next++; pending.set(id, fn); return id; }, clearTimer: (id) => pending.delete(id), count: () => pending.size,
    fire: () => { const fns = [...pending.values()]; pending.clear(); fns.forEach((f) => f()); } };
}
const tick = () => new Promise((r) => setImmediate(r));

test("入力が止まってから最新の値だけを 1 回送る（途中の値は送らない）。サーバーと同じ値は送らない", async () => {
  const t = fakeTimers(); const sent = [];
  const s = createLastQuerySaver({ save: async (q) => { sent.push(q); }, initial: "田中", ...t });
  s.set("田"); s.set("田中 "); s.set("田中 総務");
  assert.equal(t.count(), 1, "タイマーは 1 本だけ");
  assert.deepEqual(sent, []);
  t.fire(); await tick();
  assert.deepEqual(sent, ["田中 総務"]);
  s.set("x"); s.set("田中 総務");
  t.fire(); await tick();
  assert.deepEqual(sent, ["田中 総務"], "元に戻したら送らない");
  s.set("");
  await s.flush();
  assert.deepEqual(sent, ["田中 総務", ""], "空に戻したことも送る");
});

test("送信中に値が変わったら、終わってから最新の値を送る（同時に 2 本は送らない）", async () => {
  const t = fakeTimers(); const sent = []; let release; let active = 0; let maxActive = 0;
  const s = createLastQuerySaver({
    save: (q) => { sent.push(q); active++; maxActive = Math.max(maxActive, active); return new Promise((r) => { release = () => { active--; r(); }; }); }, ...t,
  });
  s.set("a"); t.fire(); await tick();
  s.set("b"); t.fire(); s.set("c"); t.fire(); await tick();
  assert.deepEqual(sent, ["a"]);
  release(); await tick(); await tick();
  assert.deepEqual(sent, ["a", "c"]);
  release(); await tick();
  assert.equal(maxActive, 1);
});

test("保存に失敗しても例外にせず、次に値が変わったときにまた送る", async () => {
  const t = fakeTimers(); const sent = []; let fail = true;
  const s = createLastQuerySaver({ save: async (q) => { sent.push(q); if (fail) throw new Error("offline"); }, ...t });
  s.set("a");
  await assert.doesNotReject(s.flush());
  fail = false;
  s.set("ab");
  await s.flush();
  assert.deepEqual(sent, ["a", "ab"]);
});
