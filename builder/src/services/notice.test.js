// 起動時のお知らせ: 名簿管理のスクリプト（sheet/Code.gs）が作る「お知らせ」シートを、ウェブアプリ（gas/notice.gs）が読んで doGet で渡す。
import test from "node:test";
import assert from "node:assert/strict";
import { loadGas, loadSheet, makeFakeSpreadsheet } from "./gasHarness.js";

const UID = "ab".repeat(32);
const DISMISSED = "addressDB.noticeDismissed.v1";
const PROPS = { ADB_SHARED_SHEET_URL: "https://docs.example.test/x" };

const roster = (ss) => ss.addSheet("職員情報", [["取得日時", "2026-04-01 09:00:00", "更新日時", "2026-04-01T00:00:00.000Z"], ["氏名"], ["田中"]]);
const withNotice = ({ title = "メンテナンス", body = "12/1 は止まります\n2 行目", start = "", end = "" } = {}) => {
  const ss = makeFakeSpreadsheet();
  roster(ss);
  ss.addSheet("お知らせ", [["項目", "内容"], ["タイトル", title], ["本文", body], ["掲載開始", start], ["掲載終了", end]]);
  return ss;
};
const injected = (g) => {
  const h = g.env.html.find((x) => x.includes("window.__ADB_NOTICE__="));
  assert.ok(h);
  return JSON.parse(h.match(/window\.__ADB_NOTICE__=(.*?);<\/script>/s)[1]);
};
const boot = (ss, userProps = {}) => {
  const g = loadGas({ props: PROPS, userProps: { "addressDB.userId.v1": UID, ...userProps }, ss });
  g.context.doGet({});
  return g;
};

test("お知らせシートがあれば doGet が { id, title, body } を渡す。無い・本文が空なら null", () => {
  const n = injected(boot(withNotice()));
  assert.match(n.id, /^[0-9a-f]{32}$/);
  assert.equal(n.title, "メンテナンス");
  assert.equal(n.body, "12/1 は止まります\n2 行目");
  const none = makeFakeSpreadsheet();
  roster(none);
  assert.equal(injected(boot(none)), null);
  assert.equal(injected(boot(withNotice({ body: "  " }))), null);
  assert.equal(injected(boot(withNotice({ title: "" }))).title, "お知らせ", "タイトルが空なら「お知らせ」");
});

test("「今後表示しない」: 保存した ID と同じなら出ない。タイトルか本文が変われば ID が変わってまた出る", () => {
  const g = boot(withNotice());
  const id = injected(g).id;
  assert.deepEqual(g.call("adbDismissNotice", { id }), { ok: true });
  assert.equal(g.env.userProps.get(DISMISSED), id);
  assert.equal(injected(boot(withNotice(), { [DISMISSED]: id })), null);
  const changed = injected(boot(withNotice({ body: "12/2 に変更" }), { [DISMISSED]: id }));
  assert.ok(changed);
  assert.notEqual(changed.id, id);
  assert.equal(injected(boot(withNotice({ end: "2099-01-01" }), { [DISMISSED]: id })), null, "掲載期間だけの変更では再表示しない");
  assert.equal(g.call("adbDismissNotice", { id: "bad" }).code, "INVALID_ARGUMENT");
  assert.equal(g.call("adbDismissNotice", null).code, "INVALID_ARGUMENT");
});

test("掲載期間: 開始前・終了後は出ない。終了が日付だけならその日の終わりまで。読めない期間なら出さない", () => {
  const g = loadGas({ props: PROPS, ss: withNotice() });
  const notice = (start, end) => g.context.AdbNoticeFromValues_([["本文", "x"], ["掲載開始", start], ["掲載終了", end]]);
  const at = (iso) => Date.parse(iso);
  const visible = (n, iso) => g.context.AdbNoticeForUser_(n, "", at(iso)) !== null;
  const n = notice("2026-12-01 09:00", "2026-12-03");
  assert.equal(visible(n, "2026-12-01T08:59:00+09:00"), false);
  assert.equal(visible(n, "2026-12-01T09:00:00+09:00"), true);
  assert.equal(visible(n, "2026-12-03T23:59:59+09:00"), true);
  assert.equal(visible(n, "2026-12-04T00:00:00+09:00"), false);
  assert.equal(visible(notice("", ""), "2030-01-01T00:00:00Z"), true);
  assert.equal(notice("あした", ""), null);
  // 日付セル（Date）の終了日も、その日の終わりまで
  const d = g.context.AdbNoticeFromValues_([["本文", "x"], ["掲載終了", g.set(`new Date(${at("2026-12-03T00:00:00+09:00")})`)]]);
  assert.equal(visible(d, "2026-12-03T12:00:00+09:00"), true);
  assert.equal(visible(d, "2026-12-04T00:00:00+09:00"), false);
});

test("doGet: お知らせはキャッシュにある間（お知らせが無いことも）スプレッドシートを開かない。開けなくても doGet は成功する", () => {
  const none = makeFakeSpreadsheet();
  roster(none);
  const g = boot(none);
  const opened = g.env.opened.length;
  g.env.html.length = 0;
  g.context.doGet({});
  assert.equal(g.env.opened.length, opened, "2 回目は開かない");
  assert.equal(injected(g), null);
  const f = loadGas({ props: PROPS, ss: withNotice() });
  f.env.openFails = true;
  assert.doesNotThrow(() => f.context.doGet({}));
  assert.equal(injected(f), null);
});

test("本文に </script> などを入れても HTML が壊れない", () => {
  const evil = "</script><script>alert(1)</script>\u2028x";
  const g = boot(withNotice({ title: evil, body: evil }));
  const all = g.env.html.join("");
  assert.ok(!all.includes("<script>alert"));
  assert.equal(injected(g).body, evil);
});

test("ウェブアプリ: シート名の指定が無いとき、お知らせシートが先頭にあっても名簿シートを読む", () => {
  const ss = makeFakeSpreadsheet();
  ss.addSheet("お知らせ", [["本文", "x"]]);
  roster(ss);
  const g = loadGas({ props: PROPS, ss });
  const res = g.call("adbGetSharedSheetInfo");
  assert.equal(res.sheetUpdatedAt, "2026-04-01T00:00:00.000Z");
});

test("名簿管理: メニュー「お知らせの編集…」で雛形のシートを作り、ウェブアプリがそのまま読める。書き出しでも消さない", () => {
  const ss = makeFakeSpreadsheet();
  roster(ss);
  const s = loadSheet({ ss, active: "admin@city.example.jp" });
  s.context.onOpen();
  assert.ok(s.env.ui.menus[0].items.some((i) => i.fn === "adbMenuNotice"));
  s.context.adbMenuNotice();
  assert.deepEqual(ss.sheetNames(), ["職員情報", "お知らせ"]);
  assert.match(s.env.ui.shown[0].message, /お知らせ: なし/);
  s.context.adbMenuNotice(); // 2 回目は作り直さない
  assert.deepEqual(ss.sheetNames(), ["職員情報", "お知らせ"]);
  // 管理者が B 列に書く
  const grid = ss.raw("お知らせ").grid;
  grid.find((r) => r[0] === "タイトル")[1] = "停止のお知らせ";
  grid.find((r) => r[0] === "本文")[1] = "本文です";
  assert.equal(injected(boot(ss)).title, "停止のお知らせ");
  assert.match(s.context.AdbStatusText_(s.context.AdbStatus_()), /お知らせ: 「停止のお知らせ」/);
  // 書き出し後の片付けで消さない
  ss.addSheet("メモ");
  s.context.AdbDeleteOtherSheets_(ss, "職員情報");
  assert.deepEqual(ss.sheetNames(), ["職員情報", "お知らせ"]);
  // 名簿シート名に「お知らせ」は使えない
  assert.throws(() => s.context.AdbNormalizeSheetTabName_("お知らせ"), /お知らせ用/);
});
