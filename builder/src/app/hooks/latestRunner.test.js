import test from "node:test";
import assert from "node:assert/strict";
import { createLatestRunner } from "./latestRunner.js";

const later = (ms, value, fail) => () => new Promise((resolve, reject) => setTimeout(() => (fail ? reject(value) : resolve(value)), ms));

test("遅れて届いた古い結果は捨て、最新の結果だけを渡す", async () => {
  const runner = createLatestRunner();
  const got = [];
  const first = runner.run(later(30, "古い"), (r) => got.push(r));
  const second = runner.run(later(5, "新しい"), (r) => got.push(r));
  await Promise.all([first, second]);
  assert.deepEqual(got, [{ ok: true, value: "新しい" }]);
});

test("失敗も最新のものだけ渡す。cancel した処理の結果は捨てる", async () => {
  const runner = createLatestRunner();
  const got = [];
  await runner.run(later(1, new Error("boom"), true), (r) => got.push(r));
  assert.equal(got[0].ok, false);
  assert.equal(got[0].error.message, "boom");
  const pending = runner.run(later(5, "x"), (r) => got.push(r));
  runner.cancel();
  await pending;
  assert.equal(got.length, 1);
});
