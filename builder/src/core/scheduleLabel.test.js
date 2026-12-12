import test from "node:test";
import assert from "node:assert/strict";
import { scheduleOf, formatSchedule, formatJstDateTime, describeUpdateSchedule, formatSourceUpdatedLabel } from "./scheduleLabel.js";

const pub = (frequency, hour, extra = {}) => ({ ok: true, schedule: { frequency, hour }, sheetConfigured: true, sheetUpdatedAt: "2026-04-01T00:00:00.000Z", ...extra });

test("頻度と時刻から文言を作る", () => {
  assert.equal(formatSchedule("yearly", 3), "毎年4/1 の 3時台");
  assert.equal(formatSchedule("twice", 3), "毎年4/1と10/1 の 3時台");
  assert.equal(formatSchedule("monthly", 0), "毎月1日 の 0時台");
  assert.equal(formatSchedule("monthly", 23), "毎月1日 の 23時台");
  assert.equal(formatSchedule("none", 3), null);
});

test("利用者向けの表示: 頻度・時刻と最終更新日時（日本時間）", () => {
  assert.deepEqual(describeUpdateSchedule("done", pub("yearly", 3)), {
    scheduleText: "名簿の自動更新：毎年4/1 の 3時台", updatedText: "指定スプレッドシートの最終更新日時：2026年4月1日 9:00",
  });
  assert.equal(describeUpdateSchedule("done", pub("twice", 5)).scheduleText, "名簿の自動更新：毎年4/1と10/1 の 5時台");
  assert.equal(describeUpdateSchedule("done", pub("monthly", 3)).scheduleText, "名簿の自動更新：毎月1日 の 3時台");
  // UTC 15:00 は日本では翌日
  assert.equal(describeUpdateSchedule("done", pub("yearly", 3, { sheetUpdatedAt: "2026-04-01T15:00:00Z" })).updatedText, "指定スプレッドシートの最終更新日時：2026年4月2日 0:00");
});

test("頻度「なし」: 自動更新なし。未更新なら「未更新」", () => {
  assert.deepEqual(describeUpdateSchedule("done", pub("none", 3, { sheetUpdatedAt: "" })), {
    scheduleText: "自動更新なし（管理者が手動で更新します）", updatedText: "指定スプレッドシートの最終更新日時：未更新",
  });
});

test("URL 未設定・確認中・取得失敗", () => {
  assert.deepEqual(describeUpdateSchedule("done", pub("yearly", 3, { sheetConfigured: false })), { scheduleText: "指定スプレッドシートが未設定です", updatedText: null });
  assert.deepEqual(describeUpdateSchedule("done", { ok: true, sheetConfigured: false, sheetUpdatedAt: "", schedule: null }), { scheduleText: "指定スプレッドシートが未設定です", updatedText: null });
  assert.equal(describeUpdateSchedule("checking", null).scheduleText, "確認中");
  assert.deepEqual(describeUpdateSchedule("done", null), { scheduleText: "取得できませんでした", updatedText: null });
});

test("頻度が分からない（読めない・未書き出し・以前の形式のシート）ときも、最終更新日時は出す", () => {
  assert.deepEqual(describeUpdateSchedule("done", { ok: true, sheetConfigured: true, sheetUpdatedAt: "2026-04-01T00:00:00Z", schedule: null }), {
    scheduleText: "名簿の自動更新：取得できませんでした", updatedText: "指定スプレッドシートの最終更新日時：2026年4月1日 9:00",
  });
  assert.equal(describeUpdateSchedule("done", { ok: true, sheetConfigured: true, sheetUpdatedAt: "", schedule: null }).updatedText, "指定スプレッドシートの最終更新日時：未更新");
});

test("頻度の取り出し: { frequency, hour } だけを受け付け、時刻が無い・不正なら 3 時", () => {
  assert.deepEqual(scheduleOf({ schedule: { frequency: "monthly" } }), { frequency: "monthly", hour: 3 });
  assert.deepEqual(scheduleOf({ schedule: { frequency: "yearly", hour: 99 } }), { frequency: "yearly", hour: 3 });
  assert.equal(scheduleOf({ schedule: { frequency: "bogus", hour: 3 } }), null);
  assert.equal(scheduleOf({ schedule: "monthly" }), null);
  assert.equal(scheduleOf({ schedule: null }), null);
  assert.equal(formatJstDateTime("garbage"), null);
});

test("名簿の更新日時: 指定スプレッドシートの更新日時（日本時間）。分からなければ「不明」", () => {
  assert.equal(formatSourceUpdatedLabel("2026-04-01T00:00:00Z"), "2026年4月1日 9:00");
  assert.equal(formatSourceUpdatedLabel(""), "不明");
  assert.equal(formatSourceUpdatedLabel(undefined), "不明");
});
