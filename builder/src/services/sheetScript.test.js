// 指定スプレッドシートに貼り付けるスクリプト（sheet/Code.gs）の検証: 書き出し・定期更新・通知・設定・メニューと、
// 「書いた名簿をウェブアプリ（gas/*.gs）が読める」こと、ウェブアプリと共通の関数が一致していること。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadGas, loadSheet, makeFakeSpreadsheet, fakeUser, gasFile, sheetFile } from "./gasHarness.js";

const ME = "admin1@city.example.jp";
const OTHER = "admin2@city.example.jp";
const pagesOf = (n, perPage) => {
  const pages = [];
  for (let i = 0; i < n; i++) pages.push(Array.from({ length: perPage }, (_, j) => fakeUser(`s${i}${j}`, [`x.${i}${j}@city.example.jp`])));
  return pages;
};
// 1 回の実行で 1 ページだけ進むようにする（時間予算 0）。
const sheetGas = (init = {}) => {
  const w = loadSheet({ active: ME, pages: pagesOf(3, 2), ...init });
  w.set("ADB_PUBLISH_BUDGET_MS = 0");
  return w;
};
const start = (w, trigger = "manual") => w.call("AdbRunPublish_", { mode: "start", trigger, by: w.env.active });
const caught = (fn) => { try { fn(); } catch (e) { return e; } return null; };
const grid = (w, name = "職員情報") => w.env.ss.raw(name).grid;
const lastResult = (w) => JSON.parse(w.env.props.get("ADB_PUBLISH_LAST_RESULT"));
const contTriggers = (w) => w.env.triggers.filter((t) => t.handler === "adbPublishContinue");
const OLD_SHEET = [["取得年月日", "2000-01-01"], ["旧見出し"], ["旧データ"]];

// ------------------------------------------------------------ 書き出し
test("書き出し: 1 回に収まらなければ続きトリガーで再開し、全件終わったら入れ替える。更新日時と自動更新を 1 行目に書く", () => {
  const pages = pagesOf(3, 2);
  pages[1].push(fakeUser("a9999")); // s/t 始まりでない職員は書かない
  const w = sheetGas({ pages });
  w.env.ss.addSheet("職員情報", OLD_SHEET);

  let res = start(w);
  assert.equal(res.done, false);
  assert.equal(res.count, 2);
  assert.ok(w.env.ss.raw("職員情報_tmp"));
  assert.equal(grid(w)[2][0], "旧データ", "途中は本番のまま");
  assert.equal(contTriggers(w).length, 1, "続きトリガーができる");

  w.context.adbPublishContinue();
  assert.equal(JSON.parse(w.env.props.get("ADB_PUBLISH_STATE")).count, 4);
  assert.equal(grid(w)[2][0], "旧データ");
  assert.equal(contTriggers(w).length, 1, "続きトリガーは 1 つだけ（作り直す）");

  w.context.adbPublishContinue();
  assert.deepEqual(w.env.ss.sheetNames(), ["職員情報"]);
  assert.equal(contTriggers(w).length, 0, "終わったら続きトリガーは残らない");
  assert.equal(w.env.props.has("ADB_PUBLISH_STATE"), false);
  const g = grid(w);
  assert.equal(g[0][0], "取得日時");
  assert.match(g[0][1], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  assert.equal(g[0][2], "更新日時");
  assert.equal(new Date(Date.parse(g[0][3])).toISOString(), g[0][3], "完了した日時（ISO 8601）");
  assert.deepEqual(g[0].slice(4, 6), ["自動更新", "none"]);
  assert.deepEqual(g[1], ["氏名", "氏", "名", "mail1", "mail2", "所属電話番号", "所属", "役職", "全メールアドレス(JSON)"]);
  assert.equal(g.length, 2 + 6);
  for (const r of g) for (const c of r) assert.equal(typeof c, "string");
  assert.ok(g.slice(2).every((r) => /^s/.test(r[3])));
  const last = lastResult(w);
  assert.deepEqual([last.ok, last.count, last.trigger, last.by, last.at], [true, 6, "manual", ME, g[0][3]]);
});

test("書き出し: 本番シートが無い初回でも作れ、最初からあった他のシートは消える", () => {
  const w = sheetGas({ pages: pagesOf(1, 3) });
  w.env.ss.addSheet("シート1");
  const res = start(w);
  assert.equal(res.done, true);
  assert.equal(res.count, 3);
  assert.deepEqual(w.env.ss.sheetNames(), ["職員情報"]);
  assert.equal(w.env.triggers.length, 0, "1 回で終われば続きトリガーは作らない");
});

test("書き出し: 途中で失敗しても本番シートは前のまま。途中状態・一時シートは捨て、次は最初からやり直す", () => {
  const w = sheetGas();
  w.env.ss.addSheet("職員情報", OLD_SHEET);
  w.env.dirFailPage = 1;
  start(w);
  const err = caught(() => w.context.adbPublishContinue());
  assert.match(err.message, /directory boom/, "トリガー関数は例外を投げる（GAS 標準の失敗通知メール用）");
  assert.deepEqual(w.env.ss.sheetNames(), ["職員情報"]);
  assert.equal(grid(w)[2][0], "旧データ");
  assert.equal(w.env.props.has("ADB_PUBLISH_STATE"), false);
  assert.equal(lastResult(w).ok, false);
  assert.match(lastResult(w).error, /directory boom/);
  assert.equal(w.env.lockHeld, false);
  w.env.dirFailPage = null;
  let res = start(w);
  assert.equal(res.count, 2);
  for (let i = 0; i < 5 && w.env.props.has("ADB_PUBLISH_STATE"); i++) w.context.adbPublishContinue();
  assert.equal(lastResult(w).ok, true);
  assert.equal(lastResult(w).count, 6);
});

test("書き出し: 古い一時シート・途中状態は、次の開始時に破棄してやり直す", () => {
  const w = sheetGas({ props: { ADB_SHARED_SHEET_NAME: "  sTAB ", ADB_PUBLISH_STATE: JSON.stringify({ runId: "stale", pageToken: "p2", nextRow: 99, count: 99, startedAt: 1, steps: 1, trigger: "manual", by: ME, sheetName: "sTAB" }) } });
  w.env.ss.addSheet("sTAB_tmp", [["ゴミ"], ["ゴミ"], ["ゴミ"]]);
  w.env.ss.addSheet("sTAB", OLD_SHEET);
  const res = start(w);
  assert.equal(res.count, 2);
  assert.notEqual(res.runId, "stale");
  assert.equal(w.env.ss.raw("sTAB_tmp").grid[2][0], "氏s00　名s00");
  assert.equal(w.env.ss.raw("sTAB_tmp").grid[4], undefined);
});

test("書き出し: 0 件・入れ替え失敗では本番を変えない（本番の名前も元に戻し、他のシートも消さない）", () => {
  let w = sheetGas({ pages: [[]] });
  w.env.ss.addSheet("職員情報", OLD_SHEET);
  assert.equal(caught(() => start(w)).code, "PUBLISH_EMPTY");
  assert.equal(grid(w)[2][0], "旧データ");
  assert.deepEqual(w.env.ss.sheetNames(), ["職員情報"]);

  w = sheetGas({ pages: pagesOf(1, 2), props: { ADB_SHARED_SHEET_NAME: "sTAB" } });
  w.env.ss.addSheet("sTAB", OLD_SHEET);
  w.env.ss.addSheet("メモ", [["残す"]]);
  w.env.ss.failRenameTo = "sTAB"; // tmp → 本番 への改名で失敗させる（本番 → _old は通る）
  assert.ok(caught(() => start(w)));
  assert.equal(grid(w, "sTAB")[2][0], "旧データ");
  assert.deepEqual(w.env.ss.sheetNames(), ["sTAB", "メモ"], "本番は元の名前に戻る（_old・_tmp が残らない）");
});

test("書き出し: 実行中（ロック中）は始めず、他の途中状態を壊さない。別の操作で始め直された続きは何もしない", () => {
  const w = sheetGas();
  const first = start(w);
  const before = w.env.props.get("ADB_PUBLISH_STATE");
  w.env.lockHeld = true;
  assert.equal(caught(() => start(w)).code, "PUBLISH_BUSY");
  assert.equal(w.env.props.get("ADB_PUBLISH_STATE"), before);
  assert.equal(w.env.lockHeld, true, "他の実行のロックを解放しない");
  w.env.lockHeld = false;
  assert.equal(caught(() => w.call("AdbPublishStepCore_", { mode: "resume", runId: "other", budgetMs: 0, trigger: "manual", by: ME })).code, "PUBLISH_SUPERSEDED");
  assert.equal(w.env.props.get("ADB_PUBLISH_STATE"), before);
  assert.equal(JSON.parse(before).runId, first.runId);
});

test("書き出し: 指定した名前のシートがあれば中身を入れ替え、無ければ作る。成功したら他のシートはすべて削除する", () => {
  let w = sheetGas({ pages: pagesOf(1, 2), props: { ADB_SHARED_SHEET_NAME: "名簿" } });
  w.env.ss.addSheet("名簿", OLD_SHEET);
  w.env.ss.addSheet("職員情報", OLD_SHEET);
  w.env.ss.addSheet("メモ", [["x"]]);
  start(w);
  assert.deepEqual(w.env.ss.sheetNames(), ["名簿"]);
  assert.equal(grid(w, "名簿")[2][0], "氏s00　名s00");
  w = sheetGas({ pages: pagesOf(1, 2), props: { ADB_SHARED_SHEET_NAME: "名簿" } });
  w.env.ss.addSheet("シート1");
  start(w);
  assert.deepEqual(w.env.ss.sheetNames(), ["名簿"]);
});

test("続きトリガー: 途中状態を始めた本人のときだけ続きを実行する。途中状態が無ければ何もしない", () => {
  const w = sheetGas();
  start(w);
  const before = w.env.props.get("ADB_PUBLISH_STATE");
  w.env.setUser(OTHER);
  w.context.adbPublishContinue();
  assert.equal(w.env.props.get("ADB_PUBLISH_STATE"), before, "別の人の続きトリガーは何もしない");
  const w2 = sheetGas();
  assert.doesNotThrow(() => w2.context.adbPublishContinue());
  assert.equal(w2.env.props.has("ADB_PUBLISH_LAST_RESULT"), false);
  assert.equal(w2.env.mails.length, 0);
});

// ------------------------------------------------------------ 定期更新
test("定期更新: 保存した人が実行担当者になり、その人のトリガーができる。名簿シートの「自動更新」も書き換える", () => {
  const w = sheetGas({ pages: pagesOf(1, 2) });
  start(w);
  let st = w.call("AdbSaveSchedule_", "yearly");
  assert.deepEqual([st.schedule, st.hour, st.owner, st.isOwner, st.hasMyTrigger], ["yearly", 3, ME, true, true]);
  assert.deepEqual(w.env.triggers.map((t) => [t.handler, t.owner, t.kind, t.hour, t.tz]), [["adbScheduledPublish", ME, "monthly1", 3, "Asia/Tokyo"]]);
  assert.deepEqual(grid(w)[0].slice(4, 6), ["自動更新", "yearly@3"]);
  w.env.setUser(OTHER);
  st = w.call("AdbSaveSchedule_", "monthly", 7);
  assert.deepEqual([st.schedule, st.hour, st.owner], ["monthly", 7, OTHER]);
  assert.equal(w.env.triggers.length, 2, "以前の担当者のトリガーは本人しか消せないので残る");
  assert.deepEqual(grid(w)[0].slice(4, 6), ["自動更新", "monthly@7"]);
  // 以前の担当者のトリガーは、次の起動で何もせず自分を消す
  w.env.setUser(ME);
  w.env.month = 4;
  w.context.adbScheduledPublish();
  assert.deepEqual(w.env.triggers.map((t) => t.owner), [OTHER]);
  assert.equal(lastResult(w).trigger, "manual", "書き出していない");
});

test("定期更新: 頻度の月だけ書き出す（毎年4/1・4/1と10/1・毎月1日）。「なし」は書き出さずトリガーを消す", () => {
  const months = { yearly: [4], twice: [4, 10], monthly: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] };
  for (const [schedule, hit] of Object.entries(months)) {
    for (let m = 1; m <= 12; m++) {
      const w = loadSheet({ active: ME, pages: pagesOf(1, 2), month: m });
      w.call("AdbSaveSchedule_", schedule, 5);
      w.context.adbScheduledPublish();
      assert.equal(w.env.props.has("ADB_PUBLISH_LAST_RESULT"), hit.includes(m), `${schedule} ${m}月`);
      if (hit.includes(m)) assert.deepEqual([lastResult(w).trigger, lastResult(w).by], ["schedule", ME]);
    }
  }
  const w = loadSheet({ active: ME, pages: pagesOf(1, 2), month: 4 });
  w.call("AdbSaveSchedule_", "yearly");
  const st = w.call("AdbSaveSchedule_", "none");
  assert.deepEqual([st.schedule, st.owner, st.hour], ["none", "", 3]);
  assert.equal(w.env.triggers.length, 0);
  w.context.adbScheduledPublish();
  assert.equal(w.env.props.has("ADB_PUBLISH_LAST_RESULT"), false);
});

test("定期更新: 1 回に収まらないときは続きトリガーで完了する。失敗するとトリガー関数が例外を投げる", () => {
  const w = sheetGas({ month: 4 });
  w.call("AdbSaveSchedule_", "yearly");
  w.context.adbScheduledPublish();
  assert.equal(contTriggers(w).length, 1);
  w.context.adbPublishContinue();
  w.context.adbPublishContinue();
  assert.deepEqual([lastResult(w).ok, lastResult(w).count, lastResult(w).trigger], [true, 6, "schedule"]);
  assert.deepEqual(w.env.triggers.map((t) => t.handler), ["adbScheduledPublish"]);
  w.env.dirFailPage = 0;
  assert.match(caught(() => w.context.adbScheduledPublish()).message, /directory boom/);
  assert.equal(lastResult(w).ok, false);
});

test("定期更新の設定: 不正な頻度・時刻（0〜23 の整数以外）・ロック中は保存せず、何も変えない", () => {
  const w = sheetGas();
  w.call("AdbSaveSchedule_", "yearly", 9);
  for (const bad of [-1, 24, 1.5, "3", NaN]) assert.equal(caught(() => w.call("AdbSaveSchedule_", "monthly", bad)).code, "BAD_REQUEST", String(bad));
  assert.equal(caught(() => w.call("AdbSaveSchedule_", "weekly")).code, "BAD_REQUEST");
  w.env.lockHeld = true;
  assert.equal(caught(() => w.call("AdbSaveSchedule_", "monthly", 1)).code, "PUBLISH_BUSY");
  w.env.lockHeld = false;
  const st = w.call("AdbStatus_");
  assert.deepEqual([st.schedule, st.hour], ["yearly", 9]);
  assert.equal(w.env.triggers.length, 1);
});

// ------------------------------------------------------------ 通知
test("通知: 成功・失敗が確定したときに 1 通ずつ（分割実行でも途中では送らない）。スプレッドシートの URL は入れ、名簿の中身は入れない", () => {
  const w = sheetGas({ props: { ADB_NOTIFY_EMAILS: "a@x.example.jp, b@x.example.jp" } });
  start(w);
  w.context.adbPublishContinue();
  assert.equal(w.env.mails.length, 0, "途中では送らない");
  w.context.adbPublishContinue();
  assert.equal(w.env.mails.length, 1);
  let m = w.env.mails[0];
  assert.equal(m.to, "a@x.example.jp,b@x.example.jp");
  assert.equal(m.subject, "[職員情報検索] 名簿の手動更新に成功しました");
  assert.match(m.body, /種別: 手動更新\n結果: 成功\n実行日時: .*（Asia\/Tokyo）\n件数: 6 件\n実行した管理者: admin1@city\.example\.jp/);
  assert.match(m.body, /\nスプレッドシート: https:\/\/example\.test\/ss$/);
  assert.ok(!/氏名s|氏s|s00@/.test(m.body));
  w.env.dirFailPage = 0;
  assert.ok(caught(() => start(w)));
  assert.equal(w.env.mails.length, 2);
  m = w.env.mails[1];
  assert.equal(m.subject, "[職員情報検索] 名簿の手動更新に失敗しました");
  assert.match(m.body, /結果: 失敗/);
  assert.match(m.body, /エラー: directory boom/);
  // 定期更新の件名
  const s = loadSheet({ active: ME, pages: pagesOf(1, 2), month: 4, props: { ADB_NOTIFY_EMAILS: "a@x.example.jp" } });
  s.call("AdbSaveSchedule_", "yearly");
  s.context.adbScheduledPublish();
  assert.deepEqual(s.env.mails.map((x) => x.subject), ["[職員情報検索] 名簿の定期更新に成功しました"]);
  assert.match(s.env.mails[0].body, /実行担当者: admin1@city\.example\.jp/);
});

test("通知: 始められなかったとき（実行中・打ち切り）と通知先が空のときは送らない。送信に失敗しても書き出しの結果は変わらない", () => {
  let w = sheetGas({ props: { ADB_NOTIFY_EMAILS: "a@x.example.jp" } });
  w.env.lockHeld = true;
  assert.ok(caught(() => start(w)));
  w.env.lockHeld = false;
  assert.ok(caught(() => w.call("AdbPublishStepCore_", { mode: "resume", runId: "x", budgetMs: 0, trigger: "manual", by: ME })));
  assert.equal(w.env.mails.length, 0);
  w = loadSheet({ active: ME, pages: pagesOf(1, 2) });
  start(w);
  assert.equal(w.env.mails.length, 0, "通知先が空");
  w = loadSheet({ active: ME, pages: pagesOf(1, 2), props: { ADB_NOTIFY_EMAILS: "a@x.example.jp" } });
  w.env.mailFails = true;
  assert.equal(start(w).done, true);
  assert.equal(lastResult(w).ok, true);
  assert.equal(lastResult(w).note, "通知メールを送信できませんでした");
  assert.ok(w.env.logs.some((l) => l.includes("通知メールの送信に失敗")));
});

test("通知先の保存: 区切り・空白除去・重複除去。不正が 1 つでもあれば保存しない。上限 10 件。空で通知なし", () => {
  const w = sheetGas();
  assert.deepEqual(w.call("AdbSaveNotifyEmails_", " A@x.example.jp;b@x.example.jp\nA@x.example.jp　c@x.example.jp "), ["A@x.example.jp", "b@x.example.jp", "c@x.example.jp"]);
  assert.equal(w.env.props.get("ADB_NOTIFY_EMAILS"), "A@x.example.jp,b@x.example.jp,c@x.example.jp");
  const err = caught(() => w.call("AdbSaveNotifyEmails_", "ok@x.example.jp, bad@, nope"));
  assert.equal(err.code, "BAD_REQUEST");
  assert.match(err.message, /bad@, nope/);
  assert.equal(caught(() => w.call("AdbSaveNotifyEmails_", Array.from({ length: 11 }, (_, i) => `u${i}@x.example.jp`).join(","))).code, "BAD_REQUEST");
  assert.equal(caught(() => w.call("AdbSaveNotifyEmails_", null)).code, "BAD_REQUEST");
  assert.equal(w.env.props.get("ADB_NOTIFY_EMAILS"), "A@x.example.jp,b@x.example.jp,c@x.example.jp");
  assert.deepEqual(w.call("AdbSaveNotifyEmails_", "  "), []);
  assert.equal(w.env.props.has("ADB_NOTIFY_EMAILS"), false);
});

test("通知のタイミング: 既定は毎回。「失敗だけ」は成功を送らず失敗を送る。「送らない」は何も送らない。不正な値は保存しない", () => {
  const w = loadSheet({ active: ME, pages: pagesOf(1, 2), props: { ADB_NOTIFY_EMAILS: "a@x.example.jp" } });
  assert.equal(w.call("AdbStatus_").notifyMode, "always");
  start(w);
  assert.equal(w.env.mails.length, 1);
  w.call("AdbSaveNotifyMode_", "failure");
  assert.equal(w.env.props.get("ADB_NOTIFY_MODE"), "failure");
  start(w);
  assert.equal(w.env.mails.length, 1, "成功は送らない");
  w.env.dirFailPage = 0;
  assert.ok(caught(() => start(w)));
  assert.equal(w.env.mails.length, 2);
  assert.match(w.env.mails[1].subject, /失敗しました/);
  w.call("AdbSaveNotifyMode_", "none");
  assert.ok(caught(() => start(w)));
  assert.equal(w.env.mails.length, 2, "送らない");
  assert.equal(caught(() => w.call("AdbSaveNotifyMode_", "sometimes")).code, "BAD_REQUEST");
  assert.equal(w.env.props.get("ADB_NOTIFY_MODE"), "none");
  w.env.props.set("ADB_NOTIFY_MODE", "bogus");
  assert.equal(w.call("AdbStatus_").notifyMode, "always");
});

// ------------------------------------------------------------ 名簿シート名
test("シート名の保存: 今の名簿シートの名前をその場で変える。新しい名前のシートが既にあれば変えない。同じ名前は changed:false", () => {
  const w = sheetGas({ pages: pagesOf(1, 2) });
  start(w);
  assert.deepEqual(w.call("AdbSaveSheetName_", " 名簿 "), { changed: true, renamed: true, name: "名簿" });
  assert.deepEqual(w.env.ss.sheetNames(), ["名簿"]);
  assert.equal(w.env.props.get("ADB_SHARED_SHEET_NAME"), "名簿");
  assert.deepEqual(w.call("AdbSaveSheetName_", "名簿"), { changed: false, renamed: false, name: "名簿" });
  w.env.ss.addSheet("別");
  assert.deepEqual(w.call("AdbSaveSheetName_", "別"), { changed: true, renamed: false, name: "別" });
  assert.deepEqual(w.env.ss.sheetNames(), ["名簿", "別"]);
  // 空は「職員情報」。空と「職員情報」の言い換えは変更なし
  const w2 = sheetGas();
  assert.deepEqual(w2.call("AdbSaveSheetName_", "職員情報"), { changed: false, renamed: false, name: "職員情報" });
  assert.deepEqual(w2.call("AdbSaveSheetName_", ""), { changed: false, renamed: false, name: "職員情報" });
  assert.equal(w2.env.props.has("ADB_SHARED_SHEET_NAME"), false);
});

test("シート名の保存: 不正な値（長すぎ・制御文字・型違い）は BAD_REQUEST。書き出し中は PUBLISH_BUSY。変わると途中状態を破棄する", () => {
  const w = sheetGas();
  for (const bad of ["x".repeat(101), "a\u0001b", 5, null]) assert.equal(caught(() => w.call("AdbSaveSheetName_", bad)).code, "BAD_REQUEST");
  start(w);
  w.env.lockHeld = true;
  assert.equal(caught(() => w.call("AdbSaveSheetName_", "名簿")).code, "PUBLISH_BUSY");
  w.env.lockHeld = false;
  assert.ok(w.env.props.has("ADB_PUBLISH_STATE"));
  w.call("AdbSaveSheetName_", "名簿");
  assert.equal(w.env.props.has("ADB_PUBLISH_STATE"), false);
});

// ------------------------------------------------------------ メニュー
test("メニュー: onOpen が「名簿管理」を出し、項目の関数がすべて定義されている", () => {
  const w = sheetGas();
  w.context.onOpen();
  assert.equal(w.env.ui.menus.length, 1);
  assert.equal(w.env.ui.menus[0].name, "名簿管理");
  assert.equal(w.env.ui.menus[0].items.length, 7);
  for (const item of w.env.ui.menus[0].items) assert.equal(typeof w.context[item.fn], "function", item.fn);
});

test("メニュー「今すぐ更新」: 確認でキャンセルすれば何もしない。OK で書き出し、結果（または続きの案内）を出す。失敗は画面に出す", () => {
  let w = loadSheet({ active: ME, pages: pagesOf(1, 2) });
  w.env.ui.answers.push("CANCEL");
  w.context.adbMenuPublishNow();
  assert.equal(w.env.props.has("ADB_PUBLISH_LAST_RESULT"), false);
  assert.match(w.env.ui.shown[0].message, /他のシート（「お知らせ」を除く）はすべて削除されます/);
  w.context.adbMenuPublishNow();
  assert.equal(lastResult(w).ok, true);
  assert.match(w.env.ui.shown.at(-1).message, /名簿を更新しました（2 件）/);
  w = sheetGas();
  w.context.adbMenuPublishNow();
  assert.match(w.env.ui.shown.at(-1).message, /続きは約 1 分後から自動で実行されます/);
  assert.equal(contTriggers(w).length, 1);
  w = loadSheet({ active: ME, pages: pagesOf(1, 2) });
  w.env.dirFailPage = 0;
  assert.doesNotThrow(() => w.context.adbMenuPublishNow());
  assert.match(w.env.ui.shown.at(-1).message, /エラー: directory boom/);
});

test("メニュー「定期更新の設定」「通知先」「シート名」「現在の設定」: 入力を保存し、キャンセル・不正な入力では変えない", () => {
  const w = loadSheet({ active: ME, pages: pagesOf(1, 2) });
  w.env.ui.answers.push("2", "6");
  w.context.adbMenuSchedule();
  assert.deepEqual([w.env.props.get("ADB_PUBLISH_SCHEDULE"), w.env.props.get("ADB_PUBLISH_HOUR"), w.env.props.get("ADB_PUBLISH_OWNER")], ["twice", "6", ME]);
  assert.match(w.env.ui.shown.at(-1).message, /定期更新: 毎年4\/1と10\/1 の 6時台/);
  w.env.ui.answers.push("9");
  w.context.adbMenuSchedule();
  assert.match(w.env.ui.shown.at(-1).message, /エラー: 0〜3 の番号/);
  w.env.ui.answers.push("1", "25");
  w.context.adbMenuSchedule();
  assert.match(w.env.ui.shown.at(-1).message, /エラー: 実行時刻は 0〜23/);
  w.context.adbMenuSchedule(); // キャンセル
  assert.equal(w.env.props.get("ADB_PUBLISH_SCHEDULE"), "twice");
  w.env.ui.answers.push("0");
  w.context.adbMenuSchedule();
  assert.deepEqual([w.env.props.get("ADB_PUBLISH_SCHEDULE"), w.env.triggers.length], ["none", 0]);

  w.env.ui.answers.push("a@x.example.jp");
  w.context.adbMenuNotifyEmails();
  assert.equal(w.env.props.get("ADB_NOTIFY_EMAILS"), "a@x.example.jp");
  w.env.ui.answers.push("2");
  w.context.adbMenuNotifyMode();
  assert.equal(w.env.props.get("ADB_NOTIFY_MODE"), "failure");
  w.env.ui.answers.push("5");
  w.context.adbMenuNotifyMode();
  assert.match(w.env.ui.shown.at(-1).message, /エラー: 0〜2 の番号/);
  assert.equal(w.env.props.get("ADB_NOTIFY_MODE"), "failure");
  w.env.ui.answers.push("名簿");
  w.context.adbMenuSheetName();
  assert.equal(w.env.props.get("ADB_SHARED_SHEET_NAME"), "名簿");
  w.context.adbMenuStatus();
  const text = w.env.ui.shown.at(-1).message;
  assert.match(text, /名簿シート: 名簿/);
  assert.match(text, /定期更新: なし/);
  assert.match(text, /通知先: a@x\.example\.jp/);
  assert.match(text, /通知のタイミング: 失敗したときだけ送る/);
  assert.match(text, /最終結果: まだありません/);
});

// ------------------------------------------------------------ ウェブアプリとの往復・一致
const URL = "https://docs.google.com/spreadsheets/d/abc123/edit";
const TRICKY = [
  { family: "", given: "", name: "田中 太郎", email: "s1@city.example.jp", email2: "t.tanaka@city.example.jp", department: "総務課", title: "係長", phone: "000-000-2111", emails: ["s1@city.example.jp", "t.tanaka@city.example.jp"] },
  { family: "", given: "", name: "=SUM(A1)", email: "s2@city.example.jp", email2: "", department: "+81 部署", title: "-係員", phone: "@phone", emails: [] },
  { family: "", given: "", name: "'=quoted", email: "s3@city.example.jp", email2: "", department: "''=twice", title: "\t先頭タブ", phone: "007", emails: ["s3@city.example.jp"] },
  { family: "", given: "", name: "", email: "s4@city.example.jp", email2: "", department: "", title: "", phone: "", emails: ["a,b@city.example.jp", "\"q\"@x.jp"] },
  { family: "", given: "", name: "'plain", email: "s5@city.example.jp", email2: "", department: "a'=b", title: "x", phone: "1-1", emails: ["s5@city.example.jp"] },
];

test("往復: 貼り付けたスクリプトが書いた名簿を、ウェブアプリが読める（行・更新日時・自動更新。シート名を変えても読める）", () => {
  const ss = makeFakeSpreadsheet();
  const w = loadSheet({ active: ME, ss, pages: pagesOf(2, 3) });
  w.call("AdbSaveSchedule_", "twice", 5);
  start(w);
  const g = loadGas({ props: { ADB_SHARED_SHEET_URL: URL }, active: "user@city.example.jp", ss });
  const read = () => { const r = g.call("AdbReadAllSheetRows_", g.call("AdbSheetConfig_")); return { ...r, updatedAt: r.meta.updatedAt }; };
  const chunk = read();
  assert.equal(chunk.rows.length, 6);
  assert.deepEqual(chunk.rows[0], { name: "氏s00　名s00", family: "氏s00", given: "名s00", email: "s00@city.example.jp", email2: "x.00@city.example.jp", phone: "000-000-2111", department: "総務課", title: "係長", emails: ["s00@city.example.jp", "x.00@city.example.jp"] });
  assert.equal(chunk.updatedAt, lastResult(w).at);
  assert.deepEqual(g.call("adbGetSharedSheetInfo"), { ok: true, sheetConfigured: true, sheetUpdatedAt: lastResult(w).at, schedule: { frequency: "twice", hour: 5 } });
  // 頻度だけ変えても、ウェブアプリから見える
  w.call("AdbSaveSchedule_", "none");
  assert.deepEqual(g.call("adbGetSharedSheetInfo").schedule, { frequency: "none", hour: 3 });
  // シート名を変えても（ウェブアプリ側の設定なしで）読める
  w.call("AdbSaveSheetName_", "名簿");
  assert.equal(read().rows.length, 6);
  // 書き出しの途中（一時シートがある間）は、前の名簿を読む
  w.set("ADB_PUBLISH_BUDGET_MS = 0");
  start(w);
  assert.deepEqual(ss.sheetNames(), ["名簿", "名簿_tmp"]);
  assert.equal(read().updatedAt, chunk.updatedAt);
});

test("往復: 配列項目・数式っぽい値・' で始まる値・空値が元の行に戻る", () => {
  const ss = makeFakeSpreadsheet();
  const w = loadSheet({ active: ME, ss });
  ss.addSheet("職員情報", w.call("AdbSheetHeaderRows_", "2026-04-01 03:00:00").concat(w.call("AdbStaffRowsToGrid_", TRICKY)));
  assert.equal(ss.raw("職員情報").grid[3][0], "'=SUM(A1)");
  assert.equal(ss.raw("職員情報").grid[4][0], "''=quoted");
  assert.equal(ss.raw("職員情報").grid[6][0], "'plain");
  const g = loadGas({ props: { ADB_SHARED_SHEET_URL: URL }, ss });
  assert.deepEqual(g.call("AdbReadAllSheetRows_", g.call("AdbSheetConfig_")).rows, TRICKY);
});

test("ウェブアプリと共通の定数（名簿の列・1 行目のラベル）は、両方のファイルで同じ値", () => {
  const w = loadSheet({});
  const g = loadGas({});
  for (const v of ["ADB_STAFF_SHEET_COLUMNS", "ADB_SHEET_FETCHED_LABEL", "ADB_SHEET_UPDATED_LABEL", "ADB_SHEET_SCHEDULE_LABEL", "ADB_SHEET_DATETIME_FORMAT", "ADB_DEFAULT_SHEET_NAME",
    "ADB_ROSTER_EMAIL_FILTER_DEFAULT", "ADB_PROP_ROSTER_EMAIL_FILTER", "ADB_ROSTER_EMAIL_FILTER_ALL"]) {
    assert.deepEqual(JSON.parse(JSON.stringify(w.set(v))), JSON.parse(JSON.stringify(g.set(v))), v);
  }
  // 名簿の絞り込みの解釈と判定も同じ
  for (const raw of [null, "", " ", "*", "＊", "^a", "(壊れた", " ^T "]) {
    const fw = w.call("AdbRosterEmailFilterResolve_", raw), fg = g.call("AdbRosterEmailFilterResolve_", raw);
    assert.equal(fw, fg, String(raw));
    for (const e of ["s1@x", "T1@x", "a1@x", "", " s2@x", null]) {
      assert.equal(w.context.AdbRosterEmailMatcher_(fw)(e), g.context.AdbRosterEmailMatcher_(fg)(e), `${raw} ${e}`);
    }
  }
});

test("appsscript.json: ウェブアプリはスプレッドシートのスコープだけ。メールアドレス・ディレクトリ・トリガー・メール送信のスコープは貼り付けるスクリプト側にある", () => {
  const scopes = (file) => JSON.parse(fs.readFileSync(file, "utf8")).oauthScopes.map((s) => s.replace("https://www.googleapis.com/auth/", "")).sort();
  assert.deepEqual(scopes(gasFile("appsscript.json")), ["spreadsheets"]);
  assert.equal(JSON.parse(fs.readFileSync(gasFile("appsscript.json"), "utf8")).dependencies, undefined, "拡張サービス（Admin SDK・People API）も使わない");
  assert.deepEqual(scopes(sheetFile("appsscript.json")), [
    "admin.directory.user.readonly", "script.container.ui", "script.scriptapp", "script.send_mail", "spreadsheets", "userinfo.email",
  ]);
  const src = fs.readFileSync(sheetFile("Code.gs"), "utf8");
  for (const api of ["AdminDirectory.Groups", "UrlFetchApp", "SpreadsheetApp.create"]) assert.ok(!src.includes(api), `${api} を使わない（グループの出力は無い）`);
});

test("書き出しの絞り込み ADB_ROSTER_EMAIL_FILTER: \"*\" で全員、上書きした正規表現、不正な値は既定。1 回の書き出しの中では開始時の設定を使う", () => {
  const run = (filter, changeMidway) => {
    const pages = pagesOf(2, 2);
    pages[0].push(fakeUser("a9999"));
    pages[1].push(fakeUser("b8888"));
    const w = sheetGas({ pages });
    if (filter !== undefined) w.env.props.set("ADB_ROSTER_EMAIL_FILTER", filter);
    start(w);
    if (changeMidway !== undefined) w.env.props.set("ADB_ROSTER_EMAIL_FILTER", changeMidway);
    for (let i = 0; i < 5 && w.env.props.has("ADB_PUBLISH_STATE"); i++) w.context.adbPublishContinue();
    return grid(w).slice(2).map((r) => r[3][0]).join("");
  };
  assert.equal(run(undefined), "ssss", "既定は s/t 始まり");
  assert.equal(run("*"), "ssassb", "\"*\" は全員");
  assert.equal(run("＊"), "ssassb");
  assert.equal(run("^[ab]"), "ab");
  assert.equal(run("(壊れた"), "ssss", "不正な正規表現は既定");
  assert.equal(run(undefined, "*"), "ssss", "途中で変えても開始時の設定");
});
