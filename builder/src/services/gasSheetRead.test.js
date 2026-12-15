// ウェブアプリ（gas/*.gs）の検証: 指定スプレッドシートの読み取り（形式・名簿シートの探し方・更新日時と自動更新）。
// ウェブアプリに管理者の機能と名簿全件を返す RPC が無いこと（書き出し・設定・検索の RPC が無く、ディレクトリを読まず、スプレッドシートへ書かない）もここで見張る。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadGas, loadSheet, gasFile } from "./gasHarness.js";

const URL = "https://docs.google.com/spreadsheets/d/abc123/edit";
const load = (init = {}) => loadGas({ props: { ADB_SHARED_SHEET_URL: URL }, active: "user@city.example.jp", ...init });
const ROWS = [
  { family: "", given: "", name: "田中 太郎", email: "s1@city.example.jp", email2: "t.tanaka@city.example.jp", department: "総務課", title: "係長", phone: "000-000-2111", emails: ["s1@city.example.jp", "t.tanaka@city.example.jp"] },
  { family: "", given: "", name: "佐藤", email: "s2@city.example.jp", email2: "", department: "人事課", title: "", phone: "007", emails: [] },
  { family: "", given: "", name: "鈴木", email: "t3@city.example.jp", email2: "", department: "", title: "", phone: "", emails: ["t3@city.example.jp"] },
];
const UPDATED = "2026-04-01T00:00:10.000Z";
// 貼り付けるスクリプト（書く側）で名簿シートの中身を作る。top で 1 行目を差し替えられる。
const writer = loadSheet({});
function gridOf(rows, { top = null, dropCol = null } = {}) {
  let grid = writer.call("AdbSheetHeaderRows_", "2026-04-01 09:00:00").concat(writer.call("AdbStaffRowsToGrid_", rows));
  grid[0][3] = UPDATED;
  if (top) grid[0] = top;
  if (dropCol !== null) grid = grid.map((r) => r.filter((_, i) => i !== dropCol));
  return grid;
}
// 名簿を全行読む内部関数（ウェブアプリはブラウザへ全件を返さないので、公開 RPC ではなく内部関数を直接呼ぶ）。失敗は { ok: false, code, error }。
function readAll(g) {
  try {
    const r = g.call("AdbReadAllSheetRows_", g.call("AdbSheetConfig_"));
    return { rows: r.rows, last: { ok: true, ...r, updatedAt: r.meta.updatedAt } };
  } catch (e) { return { rows: [], last: { ok: false, code: e.code, error: e.message } }; }
}
const readCode = (g) => readAll(g).last.code;

test("読み取り: 全行が戻り、更新日時（1 行目）・取得日時も返す", () => {
  const g = load();
  g.env.ss.addSheet("職員情報", gridOf(ROWS));
  const { rows, last } = readAll(g);
  assert.deepEqual(rows, ROWS);
  assert.deepEqual([last.rows.length, last.updatedAt, last.fetchedDate], [ROWS.length, UPDATED, "2026-04-01 09:00:00"]);
});

test("読み取り: 見出し名で列を探す（列順が違っても読める）。以前の形式（取得年月日・更新日時なし）も読め、更新日時は取得日時で代用する", () => {
  const g = load();
  const grid = gridOf(ROWS).map((r, i) => (i === 0 ? r : r.slice().reverse()));
  grid[0] = ["取得日時", "2026-04-01 09:00:00"];
  g.env.ss.addSheet("職員情報", grid);
  const { rows, last } = readAll(g);
  assert.deepEqual(rows, ROWS);
  assert.equal(last.updatedAt, "2026-04-01T00:00:00.000Z", "日本時間の 9:00 = UTC 0:00");
  const g2 = load();
  g2.env.ss.addSheet("職員情報", gridOf(ROWS, { top: ["取得年月日", "2026-04-01", "", "", "", "", ""] }));
  assert.equal(readAll(g2).last.updatedAt, "2026-04-01T00:00:00.000Z");
  assert.equal(g2.call("adbGetSharedSheetInfo").schedule, null, "自動更新の記載が無ければ null");
});

test("1 行目の解釈: 更新日時は ISO でも日本時間の文字列でもよく、自動更新は none / 頻度@時刻。不正な値は無視する", () => {
  const g = load();
  const meta = (first) => g.call("AdbSheetMetaFromTopRow_", first);
  assert.deepEqual(meta(["取得日時", "2026-04-01 09:00:00", "更新日時", UPDATED, "自動更新", "yearly@3", ""]), { updatedAt: UPDATED, schedule: { frequency: "yearly", hour: 3 } });
  assert.deepEqual(meta(["取得日時", "x", "更新日時", "2026-04-01 09:00:10", "自動更新", "none"]), { updatedAt: UPDATED, schedule: { frequency: "none", hour: 3 } });
  assert.deepEqual(meta(["取得日時", "x", "自動更新", "monthly@23", "更新日時", UPDATED]), { updatedAt: UPDATED, schedule: { frequency: "monthly", hour: 23 } }, "並びが違ってもラベルで探す");
  assert.deepEqual(meta(["取得日時", "x", "更新日時", "garbage", "自動更新", "weekly@3"]), { updatedAt: "", schedule: null });
  assert.deepEqual(meta(["取得日時", "x", "自動更新", "twice@99"]).schedule, { frequency: "twice", hour: 3 });
  assert.deepEqual(meta([]), { updatedAt: "", schedule: null });
});

test("必須列が無い・A1 が違う・emails が配列でない → SHEET_FORMAT", () => {
  for (let col = 0; col < 9; col++) {
    const g = load();
    g.env.ss.addSheet("職員情報", gridOf(ROWS, { dropCol: col }));
    // 氏・名（列 1・2）は以前の形式に無いので、無くても読める
    assert.equal(readCode(g), col === 1 || col === 2 ? undefined : "SHEET_FORMAT", `col ${col}`);
  }
  const g = load();
  g.env.ss.addSheet("職員情報", gridOf(ROWS, { top: ["日付", "x"] }));
  assert.equal(readCode(g), "SHEET_FORMAT");
  const g2 = load();
  g2.env.ss.addSheet("職員情報", gridOf(ROWS));
  g2.env.ss.raw("職員情報").grid[2][8] = "not json";
  assert.equal(readCode(g2), "SHEET_FORMAT");
  g2.env.ss.raw("職員情報").grid[2][8] = "{\"a\":1}";
  assert.equal(readCode(g2), "SHEET_FORMAT");
});

test("名簿シートの探し方: シート名の指定が無ければ 1 枚目。指定があればその名前だけ", () => {
  let g = load();
  g.env.ss.addSheet("名簿", gridOf(ROWS));
  g.env.ss.addSheet("メモ", [["自由記述"]]);
  assert.deepEqual(readAll(g).rows, ROWS, "名前に関係なく 1 枚目を読む");

  g = load({ props: { ADB_SHARED_SHEET_URL: URL, ADB_SHARED_SHEET_NAME: " sRANDOM " } });
  g.env.ss.addSheet("職員情報", gridOf(ROWS));
  const res = readAll(g).last;
  assert.equal(res.code, "SHEET_EMPTY", "指定した名前のシートだけを読む");
  assert.ok(!res.error.includes("sRANDOM") && !res.error.includes("職員情報"), "エラーにシート名を出さない");
  g.env.ss.raw("職員情報").name = "sRANDOM";
  assert.deepEqual(readAll(g).rows, ROWS);
});

test("読めないとき: URL 未設定・権限なし・シートなし・空・ヘッダだけ", () => {
  let g = loadGas({ props: {} });
  assert.equal(readCode(g), "SHEET_NOT_CONFIGURED");
  g = load();
  g.env.openFails = true;
  assert.equal(readCode(g), "SHEET_UNREADABLE");
  g = load();
  g.env.ss.addSheet("別のシート");
  assert.equal(readCode(g), "SHEET_EMPTY");
  g = load();
  g.env.ss.addSheet("職員情報");
  assert.equal(readCode(g), "SHEET_EMPTY");
  g = load();
  g.env.ss.addSheet("職員情報", gridOf([]));
  assert.equal(readCode(g), "SHEET_EMPTY");
});

test("adbGetSharedSheetInfo: 今の更新日時と自動更新を読み直す。URL は返さない。未設定・読めないときもエラーにしない", () => {
  const g = load();
  g.env.ss.addSheet("職員情報", gridOf(ROWS, { top: ["取得日時", "x", "更新日時", UPDATED, "自動更新", "yearly@4", ""] }));
  const info = g.call("adbGetSharedSheetInfo");
  assert.deepEqual(info, { ok: true, sheetConfigured: true, sheetUpdatedAt: UPDATED, schedule: { frequency: "yearly", hour: 4 } });
  assert.ok(!JSON.stringify(info).includes("abc123"));
  g.env.ss.raw("職員情報").grid[0][3] = "2026-10-01T00:00:00.000Z";
  assert.equal(g.call("adbGetSharedSheetInfo").sheetUpdatedAt, "2026-10-01T00:00:00.000Z", "キャッシュを使わず読み直す");
  g.env.openFails = true;
  assert.deepEqual(g.call("adbGetSharedSheetInfo"), { ok: true, sheetConfigured: true, sheetUpdatedAt: "", schedule: null });
  assert.deepEqual(loadGas({ props: {} }).call("adbGetSharedSheetInfo"), { ok: true, sheetConfigured: false, sheetUpdatedAt: "", schedule: null });
});

test("起動情報: 更新日時はキャッシュがあればスプレッドシートを開かず、無いときだけ開いて覚える。読めなければ \"\"。キャッシュが使えなくても動く", () => {
  const props = { ADB_SHARED_SHEET_URL: URL };
  const g = load();
  g.env.ss.addSheet("職員情報", gridOf(ROWS));
  assert.deepEqual(g.call("AdbBootInfoFromPropsOrNull_", props), { sheetConfigured: true, sheetUpdatedAt: UPDATED });
  assert.equal(g.env.opened.length, 1);
  g.env.ss.raw("職員情報").grid[0][3] = "2026-10-01T00:00:00.000Z";
  assert.deepEqual(g.call("AdbBootInfoFromPropsOrNull_", props), { sheetConfigured: true, sheetUpdatedAt: UPDATED }, "キャッシュの値（数分で切れる）");
  assert.equal(g.env.opened.length, 1, "2 回目は開かない");
  readAll(g); // 名簿を読むと、キャッシュも今の値になる
  assert.equal(g.call("AdbBootInfoFromPropsOrNull_", props).sheetUpdatedAt, "2026-10-01T00:00:00.000Z");
  assert.ok([...g.env.cache.keys()].every((k) => k.length <= 240));
  assert.ok([...g.env.cache.values()].every((v) => !v.includes("s1@") && !v.includes("abc123")), "キャッシュに名簿の中身・URL は入れない");

  const g2 = load();
  g2.env.openFails = true;
  assert.deepEqual(g2.call("AdbBootInfoFromPropsOrNull_", props), { sheetConfigured: true, sheetUpdatedAt: "" });
  const g3 = load();
  g3.env.cacheFails = true;
  g3.env.ss.addSheet("職員情報", gridOf(ROWS));
  assert.deepEqual(g3.call("AdbBootInfoFromPropsOrNull_", props), { sheetConfigured: true, sheetUpdatedAt: UPDATED });
  assert.equal(readAll(g3).last.ok, true);
  assert.deepEqual(g.call("AdbBootInfoFromPropsOrNull_", {}), { sheetConfigured: false, sheetUpdatedAt: "" });
});

test("ウェブアプリに管理者の機能・名簿全件の RPC は無い: 書き出し・設定・全件取得の関数が無く、ディレクトリを読まず、読み取りではスプレッドシートを書き換えない", () => {
  const g = load();
  for (const name of ["adbPublishStep", "adbGetAdminStatus", "adbSaveAdminSettings", "adbSaveSharedSheetUrl", "adbSaveSharedSheetName", "adbSaveNotifyEmails", "adbSendTestNotifyMail",
    "adbScheduledPublish", "adbScheduledContinue", "adbExportGroupMembersAsStaff", "adbGetStaffChunk", "adbGetAllStaff", "AdbIsAdmin_", "AdbRequireAdmin_",
    "adbGetSharedSheetChunk", "adbGetKekRing", "adbQuickSearchStaff", "AdbFetchStaffPage_", "AdbConvertUserToStaffRow_", "adbCreateSpreadsheetFromTable"]) {
    assert.equal(typeof g.context[name], "undefined", name);
  }
  const gasDir = path.dirname(gasFile("Code.gs"));
  const sources = fs.readdirSync(gasDir).filter((n) => n.endsWith(".gs")).map((n) => fs.readFileSync(path.join(gasDir, n), "utf8")).join("\n");
  for (const api of ["AdminDirectory", "People.", "UrlFetchApp", "MailApp", "ScriptApp", "Session.", "getEmail"]) assert.ok(!sources.includes(api), `${api} を使わない`);
  g.env.ss.addSheet("職員情報", gridOf(ROWS));
  g.env.ss.addSheet("メモ", [["x"]]);
  const before = JSON.stringify([g.env.ss.sheetNames(), g.env.ss.raw("職員情報").grid]);
  const url = g.env.props.get("ADB_SHARED_SHEET_URL");
  readAll(g);
  g.call("adbGetSharedSheetInfo");
  assert.deepEqual([...g.env.props.keys()], ["ADB_SHARED_SHEET_URL"], "読み取りの RPC はスクリプトプロパティを書かない");
  g.context.doGet({});
  assert.equal(JSON.stringify([g.env.ss.sheetNames(), g.env.ss.raw("職員情報").grid]), before);
  assert.deepEqual([g.env.triggers.length, g.env.mails.length, g.env.fetches.length, g.env.listCalls], [0, 0, 0, 0]);
  assert.equal(g.env.props.get("ADB_SHARED_SHEET_URL"), url, "doGet は無いキーを既定値で足すだけで、ある値は書き換えない");
});

