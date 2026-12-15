// gas/limits.gs: 検索の上限と画面の選択肢。既定値はコードに埋め込み、スクリプトプロパティで上書きでき、不正な値は既定値に戻す。
import test from "node:test";
import assert from "node:assert/strict";
import { loadGas, loadSheet, makeFakeSpreadsheet } from "./gasHarness.js";
import { DEFAULT_LIMITS } from "../core/limits.js";

const URL = "https://docs.google.com/spreadsheets/d/abc123/edit";
const QUOTA = "addressDB.searchQuota.v2";
const writer = loadSheet({});
const person = (i, extra = {}) => ({
  family: `氏${i}`, given: `名${i}`, name: `氏${i}　名${i}`, email: `s${i}@city.example.jp`, email2: "", department: "総務課", title: "", phone: `011-${i}`,
  emails: [`s${i}@city.example.jp`], ...extra,
});
const setup = (rows, props = {}) => {
  const g = loadGas({ props: { ADB_SHARED_SHEET_URL: URL, ...props }, active: "user@city.example.jp" });
  const grid = writer.call("AdbSheetHeaderRows_", "2026-04-01 09:00:00").concat(writer.call("AdbStaffRowsToGrid_", rows));
  grid[0][3] = "2026-04-01T00:00:10.000Z";
  g.env.ss.addSheet("職員情報", grid);
  return g;
};
const limitsOf = (props) => loadGas({}).call("AdbLimitsFromProps_", props);
const DEF = {
  maxRows: 50, windowMaxPeople: 500, windowMaxCalls: 300, dayMaxPeople: 500, weekMaxPeople: 2000, monthMaxPeople: 2000,
  pageSizeOptions: [10, 15, 20, 50], defaultPageSize: 50, searchDelayMaxMs: 5000, searchDelayDefaultMs: 800,
};

test("既定値は今の値のまま（プロパティ未設定・null）。画面側の既定値とも一致する", () => {
  assert.deepEqual(limitsOf({}), DEF);
  assert.deepEqual(limitsOf(null), DEF);
  const g = loadGas({});
  const client = g.call("AdbClientLimits_", g.call("AdbLimitsFromProps_", {}));
  assert.deepEqual(client, JSON.parse(JSON.stringify(DEFAULT_LIMITS)));
});

test("スクリプトプロパティで上書きできる（全角数字・空白・区切りの揺れは可）", () => {
  assert.deepEqual(limitsOf({
    ADB_SEARCH_MAX_ROWS: "100", ADB_SEARCH_WINDOW_MAX_PEOPLE: " 800 ", ADB_SEARCH_WINDOW_MAX_CALLS: "１０００",
    ADB_SEARCH_DAY_MAX_PEOPLE: "700", ADB_SEARCH_WEEK_MAX_PEOPLE: "3000", ADB_SEARCH_MONTH_MAX_PEOPLE: "5000",
    ADB_PAGE_SIZE_OPTIONS: "100, 25 50、25", ADB_DEFAULT_PAGE_SIZE: "25",
    ADB_SEARCH_DELAY_MAX_MS: "10000", ADB_SEARCH_DELAY_DEFAULT_MS: "1500",
  }), {
    maxRows: 100, windowMaxPeople: 800, windowMaxCalls: 1000, dayMaxPeople: 700, weekMaxPeople: 3000, monthMaxPeople: 5000,
    pageSizeOptions: [25, 50, 100], defaultPageSize: 25, searchDelayMaxMs: 10000, searchDelayDefaultMs: 1500,
  });
});

test("不正な値（空・整数でない・範囲外）はその項目だけ既定値", () => {
  for (const bad of ["", " ", "abc", "1.5", "-1", "0", "1e3", "999999999999", "infinity", "in f"]) {
    assert.deepEqual(limitsOf({
      ADB_SEARCH_MAX_ROWS: bad, ADB_SEARCH_WINDOW_MAX_PEOPLE: bad, ADB_SEARCH_WINDOW_MAX_CALLS: bad,
      ADB_SEARCH_DAY_MAX_PEOPLE: bad, ADB_SEARCH_WEEK_MAX_PEOPLE: bad, ADB_SEARCH_MONTH_MAX_PEOPLE: bad, ADB_PAGE_SIZE_OPTIONS: bad, ADB_DEFAULT_PAGE_SIZE: bad,
    }), DEF, bad);
  }
  // 1 回の人数・窓の人数には上限が無い（選択肢も 1 回の人数まで選べる）
  assert.deepEqual(limitsOf({ ADB_SEARCH_MAX_ROWS: "5000", ADB_SEARCH_WINDOW_MAX_PEOPLE: "100000", ADB_PAGE_SIZE_OPTIONS: "50,500,5000", ADB_DEFAULT_PAGE_SIZE: "500" }),
    { ...DEF, maxRows: 5000, windowMaxPeople: 100000, pageSizeOptions: [50, 500, 5000], defaultPageSize: 500 });
  assert.equal(limitsOf({ ADB_SEARCH_DELAY_MAX_MS: "60001" }).searchDelayMaxMs, 5000);
  assert.equal(limitsOf({ ADB_SEARCH_DELAY_MAX_MS: "0", ADB_SEARCH_DELAY_DEFAULT_MS: "" }).searchDelayDefaultMs, 0, "既定が最大を超えれば最大");
  assert.deepEqual(limitsOf({ ADB_PAGE_SIZE_OPTIONS: "10,x,20" }).pageSizeOptions, [10, 15, 20, 50], "1 つでも不正なら既定の選択肢");
  assert.deepEqual(limitsOf({ ADB_PAGE_SIZE_OPTIONS: "1,2,3,4,5,6,7,8,9,10,11" }).pageSizeOptions, [10, 15, 20, 50], "11 個以上は不正");
  assert.equal(limitsOf({ ADB_DEFAULT_PAGE_SIZE: "30" }).defaultPageSize, 50, "選択肢に無い既定は使わない");
});

test("選択肢のうち 1 回の人数を超える値は 1 回の人数にそろえ、同じ値は 1 つにまとめる。既定の表示件数も 1 回の人数まで", () => {
  assert.deepEqual(limitsOf({ ADB_SEARCH_MAX_ROWS: "20" }), { ...DEF, maxRows: 20, pageSizeOptions: [10, 15, 20], defaultPageSize: 20 });
  assert.deepEqual(limitsOf({ ADB_SEARCH_MAX_ROWS: "5" }).pageSizeOptions, [5]);
  assert.deepEqual(limitsOf({ ADB_SEARCH_MAX_ROWS: "30", ADB_PAGE_SIZE_OPTIONS: "10,20,50,100" }).pageSizeOptions, [10, 20, 30]);
  assert.deepEqual(limitsOf({ ADB_SEARCH_MAX_ROWS: "30", ADB_PAGE_SIZE_OPTIONS: "40,60" }).pageSizeOptions, [30]);
  assert.deepEqual(limitsOf({ ADB_PAGE_SIZE_OPTIONS: "20,10,20,10" }).pageSizeOptions, [10, 20], "同じ値は 1 つ");
  assert.equal(limitsOf({ ADB_SEARCH_MAX_ROWS: "30", ADB_PAGE_SIZE_OPTIONS: "10,100", ADB_DEFAULT_PAGE_SIZE: "100" }).defaultPageSize, 30);
});

test("検索は上書きした上限に従う（1 回の人数・窓の人数・回数）", () => {
  const rows = Array.from({ length: 300 }, (_, i) => person(i, { department: `課${Math.floor(i / 50)}` }));
  const g = setup(rows, { ADB_SEARCH_MAX_ROWS: "20", ADB_SEARCH_WINDOW_MAX_PEOPLE: "40", ADB_SEARCH_WINDOW_MAX_CALLS: "100" });
  let r = g.call("adbSearchStaff", { query: "所属:^課0$" });
  assert.deepEqual([r.ok, r.total, r.rows.length], [true, 50, 20]);
  assert.equal(g.call("adbGetSearchRemaining").windowPeople, 20);
  r = g.call("adbSearchStaff", { query: "所属:^課1$" }); // 40 人に達する。この回は返す
  assert.equal(r.ok, true);
  r = g.call("adbSearchStaff", { query: "所属:^課2$" });
  assert.equal(r.code, "SEARCH_LIMIT");
  assert.ok(JSON.parse(g.env.userProps.get(QUOTA)).lockedUntil > 0);

  const g2 = setup(rows, { ADB_SEARCH_WINDOW_MAX_CALLS: "2" });
  assert.equal(g2.call("adbSearchStaff", { query: "氏1" }).ok, true);
  assert.equal(g2.call("adbSearchStaff", { query: "氏2" }).ok, true, "2 回目は返る");
  assert.equal(g2.call("adbSearchStaff", { query: "氏1" }).code, "SEARCH_LIMIT");
  assert.equal(g2.call("adbGetSearchRemaining").searches, 0);
});

test("検索は上書きした 1 日の上限に従う。不正な値なら既定（500 人）", () => {
  const rows = Array.from({ length: 300 }, (_, i) => person(i, { department: `課${Math.floor(i / 50)}` }));
  const g = setup(rows, { ADB_SEARCH_DAY_MAX_PEOPLE: "60" });
  assert.equal(g.call("adbSearchStaff", { query: "所属:^課0$" }).ok, true);
  const over = g.call("adbSearchStaff", { query: "所属:^課1$" });
  assert.deepEqual([over.ok, over.code, over.rows, over.total], [false, "SEARCH_LIMIT_EXCEEDED", undefined, undefined], "60 人を超える回は返さない");
  assert.match(over.error, /あと 10 人まで表示できます/);
  assert.equal(g.call("adbSearchStaff", { query: "氏名:^氏50　 or 氏名:^氏51　 or 氏名:^氏52　 or 氏名:^氏53　 or 氏名:^氏54　 or 氏名:^氏55　 or 氏名:^氏56　 or 氏名:^氏57　 or 氏名:^氏58　 or 氏名:^氏59　" }).ok, true, "60 人ちょうどまでは返す");
  assert.equal(g.call("adbSearchStaff", { query: "所属:^課2$" }).code, "SEARCH_LIMIT");

  const g2 = setup(rows, { ADB_SEARCH_DAY_MAX_PEOPLE: "たくさん" });
  for (let d = 0; d < 6; d++) assert.equal(g2.call("adbSearchStaff", { query: `所属:^課${d}$` }).ok, true);
  assert.deepEqual([g2.call("adbGetSearchRemaining").dayPeople], [200]);
});

test("検索のスクリプトプロパティの読み出しは 1 回（シートの設定と上限を同じ読み出しから作る）", () => {
  const g = setup([person(1)]);
  g.call("adbSearchStaff", { query: "総務" }); // 名簿の構築
  const before = g.env.reads.script;
  g.call("adbSearchStaff", { query: "総務" });
  assert.equal(g.env.reads.script - before, 1);
});

test("窓の人数・回数、日・週・月の人数は inf（大文字・小文字・全角・前後の空白を問わない）で無制限。1 回の人数は inf を受け付けない", () => {
  for (const inf of ["inf", "INF", "Inf", " iNf ", "ｉｎｆ", "ＩＮＦ"]) {
    const l = loadGas({}).context.AdbLimitsFromProps_({ ADB_SEARCH_WINDOW_MAX_PEOPLE: inf, ADB_SEARCH_WINDOW_MAX_CALLS: inf }); // Infinity は JSON にできないので直接見る
    assert.deepEqual([l.windowMaxPeople, l.windowMaxCalls], [Infinity, Infinity], inf);
  }
  const p = loadGas({}).context.AdbLimitsFromProps_({ ADB_SEARCH_MAX_ROWS: "inf", ADB_SEARCH_DAY_MAX_PEOPLE: "Inf", ADB_SEARCH_WEEK_MAX_PEOPLE: "ＩＮＦ", ADB_SEARCH_MONTH_MAX_PEOPLE: " inf " });
  assert.deepEqual([p.maxRows, p.dayMaxPeople, p.weekMaxPeople, p.monthMaxPeople], [50, Infinity, Infinity, Infinity]);
});

test("検索は inf の窓の上限で止まらない（人数・回数）。残りは \"inf\"、人数は日・週・月の残りで決まる", () => {
  const rows = Array.from({ length: 1500 }, (_, i) => person(i, { department: `課${Math.floor(i / 50)}` }));
  const g = setup(rows, { ADB_SEARCH_WINDOW_MAX_PEOPLE: "inf", ADB_SEARCH_WINDOW_MAX_CALLS: "INF", ADB_SEARCH_DAY_MAX_PEOPLE: "100000", ADB_SEARCH_WEEK_MAX_PEOPLE: "100000", ADB_SEARCH_MONTH_MAX_PEOPLE: "100000" });
  for (let d = 0; d < 30; d++) assert.equal(g.call("adbSearchStaff", { query: `所属:^課${d}$` }).ok, true, `課${d}`);
  // 回数は直前と違う検索語のときだけ数えるので、課0 の 50 人に当たる 2 つの検索語を交互に使う
  for (let i = 0; i < 400; i++) assert.equal(g.call("adbSearchStaff", { query: i % 2 ? "所属:^課0$" : "所属:課0$" }).ok, true);
  const q = JSON.parse(g.env.userProps.get(QUOTA));
  assert.deepEqual([q.calls, q.lockedUntil], [430, 0]);
  const rem = g.call("adbGetSearchRemaining");
  assert.deepEqual(rem, { ok: true, people: 98500, searches: "inf", windowPeople: "inf", dayPeople: 98500, weekPeople: 98500, monthPeople: 98500 });
  // 窓の人数だけ inf: 1 日の上限（既定 500 人）で止まる
  const g2 = setup(rows, { ADB_SEARCH_WINDOW_MAX_PEOPLE: "inf" });
  for (let d = 0; d < 10; d++) assert.equal(g2.call("adbSearchStaff", { query: `所属:^課${d}$` }).ok, true);
  assert.equal(g2.call("adbSearchStaff", { query: "所属:^課10$" }).code, "SEARCH_LIMIT");
  assert.deepEqual([g2.call("adbGetSearchRemaining").windowPeople, g2.call("adbGetSearchRemaining").searches], ["inf", 290]);
});

test("日・週・月も inf にすれば、その項目では止まらない。すべて inf なら残りはすべて \"inf\"", () => {
  const rows = Array.from({ length: 1500 }, (_, i) => person(i, { department: `課${Math.floor(i / 50)}` }));
  const all = { ADB_SEARCH_WINDOW_MAX_PEOPLE: "inf", ADB_SEARCH_WINDOW_MAX_CALLS: "inf", ADB_SEARCH_DAY_MAX_PEOPLE: "inf", ADB_SEARCH_WEEK_MAX_PEOPLE: "inf", ADB_SEARCH_MONTH_MAX_PEOPLE: "inf" };
  const g = setup(rows, all);
  for (let d = 0; d < 30; d++) assert.equal(g.call("adbSearchStaff", { query: `所属:^課${d}$` }).ok, true, `課${d}`);
  assert.deepEqual(g.call("adbGetSearchRemaining"), { ok: true, people: "inf", searches: "inf", windowPeople: "inf", dayPeople: "inf", weekPeople: "inf", monthPeople: "inf" });
  // 日だけ有限: 日の上限で止まり、週・月は inf のまま
  const g2 = setup(rows, { ...all, ADB_SEARCH_DAY_MAX_PEOPLE: "100" });
  assert.equal(g2.call("adbSearchStaff", { query: "所属:^課0$" }).ok, true);
  assert.equal(g2.call("adbSearchStaff", { query: "所属:^課1$" }).ok, true);
  assert.equal(g2.call("adbSearchStaff", { query: "所属:^課2$" }).code, "SEARCH_LIMIT");
  const rem = g2.call("adbGetSearchRemaining");
  assert.deepEqual([rem.people, rem.dayPeople, rem.weekPeople, rem.monthPeople], [0, 0, "inf", "inf"]);
});

test("doGet は画面の分だけ（1 回の人数・選択肢・遅延）を __ADB_LIMITS__ として渡す。窓・日・週・月の上限は渡さない", () => {
  const ss = makeFakeSpreadsheet();
  ss.addSheet("職員情報", [["取得日時", "2026-04-01 09:00:00", "更新日時", "2026-04-01T00:00:00.000Z", "自動更新", "none", ""], ["氏名"], ["田中"]]);
  const g = loadGas({ props: { ADB_SHARED_SHEET_URL: URL, ADB_PAGE_SIZE_OPTIONS: "10,30", ADB_DEFAULT_PAGE_SIZE: "30", ADB_SEARCH_DAY_MAX_PEOPLE: "100", ADB_SEARCH_WEEK_MAX_PEOPLE: "100", ADB_SEARCH_WINDOW_MAX_PEOPLE: "inf" }, ss });
  g.context.doGet({});
  assert.deepEqual(g.env.reads.script, 1);
  const h = g.env.html.find((x) => x.includes("window.__ADB_LIMITS__="));
  const v = JSON.parse(h.match(/window\.__ADB_LIMITS__=(.*?);<\/script>/s)[1]);
  assert.deepEqual(v, { maxRows: 50, pageSizeOptions: [10, 30], defaultPageSize: 30, searchDelayMaxMs: 5000, searchDelayDefaultMs: 800 });
});

test("窓の上限を途中で下げると、すでに超えている利用者はその窓の終わりまで止まる（残りも 0）", () => {
  const rows = Array.from({ length: 300 }, (_, i) => person(i, { department: `課${Math.floor(i / 50)}` }));
  const g = setup(rows);
  assert.equal(g.call("adbSearchStaff", { query: "所属:^課0$" }).ok, true);
  assert.equal(g.call("adbSearchStaff", { query: "所属:^課1$" }).ok, true); // 100 人
  g.env.props.set("ADB_SEARCH_WINDOW_MAX_PEOPLE", "80");
  assert.equal(g.call("adbSearchStaff", { query: "所属:^課2$" }).code, "SEARCH_LIMIT");
  assert.deepEqual([g.call("adbGetSearchRemaining").windowPeople, g.call("adbGetSearchRemaining").searches], [0, 0]);
  g.env.props.set("ADB_SEARCH_WINDOW_MAX_PEOPLE", "200"); // 戻せば（記録した解除時刻が無いので）続けられる
  assert.equal(g.call("adbSearchStaff", { query: "所属:^課2$" }).ok, true);
});
