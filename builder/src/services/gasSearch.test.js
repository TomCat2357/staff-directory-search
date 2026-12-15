// gas/searchEngine.gs・rosterCache.gs・searchApi.gs（サーバー側の検索）の検証。
// 検索の構文は以前ブラウザにあった検索エンジン（searchEngine.test.js）と同じ挙動を保つ。名簿はスクリプトキャッシュに分けて覚える。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadGas, loadSheet, gasFile } from "./gasHarness.js";

const URL = "https://docs.google.com/spreadsheets/d/abc123/edit";
const UPDATED = "2026-04-01T00:00:10.000Z";
const QUOTA = "addressDB.searchQuota.v2";
const SEEN = "addressDB.searchQuotaSeen.v2.";
const LEGACY_QUOTA = "addressDB.searchQuota.v1";
const PERIOD = "addressDB.searchQuotaPeriod.v1";
const writer = loadSheet({});

const person = (i, extra = {}) => ({
  family: `氏${i}`, given: `名${i}`, name: `氏${i}　名${i}`, email: `s${i}@city.example.jp`, email2: "", department: "総務課", title: "", phone: `011-${i}`,
  emails: [`s${i}@city.example.jp`], ...extra,
});
const gridOf = (rows) => {
  const grid = writer.call("AdbSheetHeaderRows_", "2026-04-01 09:00:00").concat(writer.call("AdbStaffRowsToGrid_", rows));
  grid[0][3] = UPDATED;
  return grid;
};
const setup = (rows, init = {}) => {
  const g = loadGas({ props: { ADB_SHARED_SHEET_URL: URL }, active: "user@city.example.jp", ...init });
  g.env.ss.addSheet("職員情報", gridOf(rows));
  return g;
};
const search = (g, query) => g.call("adbSearchStaff", { query });
const emails = (g, query) => {
  const r = search(g, query);
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.rows.map((x) => x.email).sort();
};
const quota = (g) => JSON.parse(g.env.userProps.get(QUOTA));
// 窓で返した人の印（8 文字ずつ。1,000 人ごとに別の値）をつないだもの
const seenOf = (g) => { let s = ""; for (let i = 0; g.env.userProps.has(SEEN + i); i++) s += g.env.userProps.get(SEEN + i); return s; };
const seenCount = (g) => seenOf(g).length / 8;
// 残りの人数・回数（サーバーは返さないので、保存された状態から数える）
const left = (g) => {
  const q = g.env.userProps.has(QUOTA) ? quota(g) : null;
  return { people: Math.max(0, 500 - (q ? q.carried + seenCount(g) : 0)), searches: Math.max(0, 300 - (q ? q.calls : 0)) };
};
const period = (g) => JSON.parse(g.env.userProps.get(PERIOD));
// サーバーの時刻を ms（ミリ秒）に合わせる（日・月の区切りを試すため。最初の検索の前に呼ぶ）
const at = (g, ms) => { g.env.timeShift = ms - Date.now(); };
const jst = (y, m, d, h = 0, min = 0) => Date.UTC(y, m - 1, d, h, min) - 9 * 3600 * 1000;
const metaOf = (g) => JSON.parse(g.env.cache.get([...g.env.cache.keys()].find((k) => k.startsWith("adb.rosterMeta.v2|"))));
const chunkKeys = (g) => [...g.env.cache.keys()].filter((k) => k.startsWith("adb.roster.v2|"));
const sorted = (a) => [...a].sort();
// 回数は直前と違う検索語のときだけ数えるので、繰り返し数えたいときは同じ人に当たる 2 つの検索語を交互に使う
const alt = (i) => (i % 2 ? "総務" : "総務課");

// 以前の検索エンジンのテストと同じ名簿（メール 2 は emails の 2 件目から決まる）
const OLD = [
  { name: "伊藤 恵子", email: "s001@city.example.jp", email2: "ito.keiko@city.example.jp", phone: "011-1", department: "総務課", title: "係長" },
  { name: "吉田 浩", email: "s002@city.example.jp", email2: "yoshida.hiroshi@city.example.jp", phone: "011-2", department: "企画課", title: "" },
  { name: "小林 智子", email: "t003@city.example.jp", email2: "", phone: "011-3", department: "総務課", title: "課長" },
  { name: "田中 太郎", email: "s004@city.example.jp", email2: "", phone: "011-4", department: "人事課", title: "" },
].map((r) => ({ family: "", given: "", ...r, emails: [r.email, r.email2].filter(Boolean) }));
const E1 = "s001@city.example.jp", E2 = "s002@city.example.jp", E3 = "t003@city.example.jp", E4 = "s004@city.example.jp";

test("従来の構文: 空白は AND、or は OR、列指定、括弧。空の検索は検索しない", () => {
  const g = setup(OLD);
  assert.deepEqual(emails(g, "総務課"), [E1, E3]);
  assert.deepEqual(emails(g, "総務課 課長"), [E3]);
  assert.deepEqual(emails(g, "伊藤 or 田中"), [E1, E4]);
  assert.deepEqual(emails(g, "( 所属:総務 or 所属:企画 ) 氏名:吉田"), [E2]);
  assert.deepEqual(emails(g, "総務課 and 課長"), [E3]);
  assert.deepEqual(emails(g, "（ 所属:総務 or 所属:企画 ） 氏名:吉田"), [E2], "全角括弧");
  assert.deepEqual(emails(g, "所属:(総務|企画)課 役職:^$"), [E2], "括弧が値に食い込めば正規表現");
  assert.deepEqual(emails(g, "mail:ito.keiko"), [E1], "mail は mail1/mail2 の両方");
  assert.deepEqual(emails(g, "mail2:yoshida"), [E2]);
  assert.deepEqual(emails(g, "mail1:yoshida"), []);
  assert.deepEqual(emails(g, "TEL:011-3"), [E3]);
  assert.deepEqual(emails(g, "ＳＯＵＭＵ OR 総務"), [E1, E3], "全角英字・OR の大文字");
  assert.deepEqual(emails(g, "不明な列:総務"), [], "未知の別名は全列対象の値として扱う");
  assert.deepEqual(emails(g, "氏名:田中\\s太郎"), [E4], "スペースを挟む文字列は \\s で探せる（説明文の例）");
});

test("括弧は語にくっついていてもグループ化。対応の無い括弧は検索語（値）の一部", () => {
  const g = setup(OLD);
  const want = [E2];
  for (const q of ["(所属:総務 or 所属:企画) 氏名:吉田", "（所属:総務 or 所属:企画） 氏名:吉田", "((所属:総務 or 所属:企画)) 氏名:吉田", "氏名:吉田 (所属:総務 or 所属:企画)"]) {
    assert.deepEqual(emails(g, q), want, q);
  }
  assert.deepEqual(emails(g, "(伊藤;田中)"), [E1, E4], "セミコロンとも組み合わせられる");
  assert.deepEqual(g.call("AdbParseSearchQuery_", "(a or b) c"), g.call("AdbParseSearchQuery_", "( a or b ) c"));
  assert.deepEqual(emails(g, "所属:(総務|企画)課 役職:^$"), [E2], "語の途中の括弧は正規表現");
  assert.deepEqual(emails(g, "所属:(総務|企画) 役職:^$"), [E2], "末尾の ) に対応する ( が無ければ値のまま（正規表現）");

  const p = setup([person(1, { title: "(仮)" }), person(2, { title: "仮" }), person(3, { title: "a(b" })]);
  assert.deepEqual(emails(p, "("), ["s1@city.example.jp", "s3@city.example.jp"], "単独の ( は検索語");
  assert.deepEqual(emails(p, ")"), ["s1@city.example.jp"], "単独の ) は検索語");
  assert.deepEqual(emails(p, "(仮"), ["s1@city.example.jp"], "対応の無い ( はくっついたまま値");
  assert.deepEqual(emails(p, "( 仮"), ["s1@city.example.jp"], "空白で離した単独の ( も、対応が無ければ値");
  assert.deepEqual(emails(p, "仮)"), ["s1@city.example.jp"]);
  assert.deepEqual(emails(p, "(仮)"), ["s1@city.example.jp", "s2@city.example.jp"], "対応していればグループ化");
});

test("正規表現が不正ならリテラル一致に退避し、例外にしない", () => {
  const rows = [person(1, { title: "a(b" }), person(2, { title: "ab" })];
  const g = setup(rows);
  assert.deepEqual(emails(g, "a(b"), ["s1@city.example.jp"]);
  assert.deepEqual(emails(g, "役職:a(b"), ["s1@city.example.jp"]);
  assert.deepEqual(emails(g, "[ab"), []);
});

test("セミコロン区切りは OR（空白の有無を問わない・全角も可）。コピーしたアドレスをそのまま貼ればその人たちが出る", () => {
  const g = setup(OLD);
  const want = [E1, E2, E3];
  for (const q of [
    "s001@city.example.jp; s002@city.example.jp; t003@city.example.jp",
    "s001@city.example.jp;s002@city.example.jp;t003@city.example.jp",
    "s001@city.example.jp ;s002@city.example.jp ; t003@city.example.jp",
    "s001@city.example.jp；s002@city.example.jp； t003@city.example.jp",
    "S001@CITY.example.jp;\n s002@city.example.jp;\tt003@city.example.jp",
  ]) assert.deepEqual(emails(g, q), want, q);
  assert.deepEqual(emails(g, "ito.keiko@city.example.jp; yoshida.hiroshi@city.example.jp"), [E1, E2], "mail2 でも当たる");
  assert.deepEqual(g.call("AdbParseSearchQuery_", "a;b"), g.call("AdbParseSearchQuery_", "a or b"));
});

test("余分なセミコロン（先頭・末尾・連続・or や括弧の隣）は無視し、全件ヒットにならない", () => {
  const g = setup(OLD);
  for (const q of ["伊藤; 田中;", ";伊藤;田中", "伊藤;;; 田中", "伊藤 ; or 田中", "伊藤 or ; 田中", "( 伊藤; 田中; )", "( ; 伊藤 ; 田中 )"]) {
    assert.deepEqual(emails(g, q), [E1, E4], q);
  }
  assert.deepEqual(emails(g, "伊藤;"), [E1]);
});

test("セミコロンは他の構文と組み合わせられる（AND の方が先に結びつく）", () => {
  const g = setup(OLD);
  assert.deepEqual(emails(g, "所属:総務 課長; 田中"), [E4, E3]);
  assert.deepEqual(emails(g, "( 伊藤; 小林 ) 所属:総務 役職:課長"), [E3]);
});

test("氏・名の列指定で検索できる（結果には氏・名を出さない）", () => {
  const g = setup([person(1, { name: "田中　太郎", family: "田中", given: "太郎" }), person(2, { name: "太田　田中", family: "太田", given: "田中" })]);
  assert.deepEqual(emails(g, "氏:田中"), ["s1@city.example.jp"]);
  assert.deepEqual(emails(g, "名:田中"), ["s2@city.example.jp"]);
  assert.deepEqual(emails(g, "苗字:田中"), ["s1@city.example.jp"]);
  assert.deepEqual(emails(g, "姓:田中"), ["s1@city.example.jp"]);
  assert.deepEqual(emails(g, "given:太郎"), ["s1@city.example.jp"]);
});

test("空の検索（検索語なし・値の無い括弧や or や ;）は検索せず、回数にも人数にも数えない。状態も書かない", () => {
  const g = setup(OLD);
  for (const q of ["", "   ", "( )", "or", ";", "and", "( ; ) or", "；"]) {
    assert.deepEqual(search(g, q), { ok: true, total: 0, available: 0, offset: 0, rows: [], updatedAt: UPDATED, generation: metaOf(g).gen }, JSON.stringify(q));
  }
  assert.equal(g.env.userProps.has(QUOTA), false);
  search(g, "総務");
  assert.equal(left(g).searches, 299);
  const before = g.env.userProps.get(QUOTA);
  search(g, "( )");
  assert.deepEqual(left(g), { people: 498, searches: 299 }, "空の検索は数えない");
  assert.equal(g.env.userProps.get(QUOTA), before);
  g.env.userLockHeld = true;
  assert.equal(search(g, "").ok, true, "ユーザーロックは要らない");
});

test("前処理: s/t 始まり以外の人を除き、半角カナを全角にし、氏・名は無ければ氏名から補い、mail2 は emails から決める。emails は覚えない", () => {
  const rows = [
    person(1, { name: "ﾀﾅｶ ｼﾞﾛｳ", family: "", given: "", emails: ["s1@city.example.jp", "jiro.tanaka@city.example.jp"] }),
    { ...person(2), email: "x2@city.example.jp", name: "除外 花子" },
    { ...person(3), email: " T3@city.example.jp", name: "佐藤 三郎" },
    person(4, { name: "山田", family: "ﾔﾏﾀﾞ", given: "" }),
  ];
  const g = setup(rows);
  const r = search(g, "s1@ or t3@ or 山田 or やまだ");
  assert.equal(r.ok, true);
  assert.equal(r.total, 3);
  const byEmail = Object.fromEntries(r.rows.map((x) => [x.email.trim(), x]));
  assert.equal(byEmail["s1@city.example.jp"].name, "タナカ ジロウ");
  assert.equal(byEmail["s1@city.example.jp"].email2, "jiro.tanaka@city.example.jp");
  assert.equal(byEmail["s4@city.example.jp"].name, "山田");
  assert.deepEqual(emails(g, "氏:タナカ 名:ジロウ"), ["s1@city.example.jp"], "氏名を最初の空白で分ける。カナの種類は区別しない");
  assert.deepEqual(emails(g, "氏:やまだ"), ["s4@city.example.jp"], "半角カナの氏");
  assert.equal(search(g, "x2@").total, 0, "主メールが s/t で始まらない人は出ない");
  const stored = chunkKeys(g).map((k) => g.env.cache.get(k)).join("");
  assert.ok(!stored.includes("除外"));
  assert.ok(!stored.includes("emails"));
  for (const row of JSON.parse(g.env.cache.get(chunkKeys(g)[0]))) {
    assert.ok(row.length === 8 || row.length === 9, "8 列（＋正規化して変わる列があれば 9 番目に正規化済みの列）");
    if (row.length === 9) {
      assert.equal(row[8].length, 8);
      row[8].forEach((v, c) => assert.ok(v === 0 || v !== row[c], "変わらない列は 0"));
    }
  }
});

test("50 件超: total は全体、rows は 50 件。同じ検索を繰り返しても同じ 50 人（番号が安定）。50 件以下は全件。rows に番号・氏・名・emails は無い", () => {
  const rows = Array.from({ length: 250 }, (_, i) => person(i, { department: i < 40 ? "企画課" : "総務課" }));
  const g = setup(rows);
  const a = search(g, "総務課");
  assert.equal(a.ok, true);
  assert.equal(a.total, 210);
  assert.equal(a.rows.length, 50);
  assert.deepEqual(Object.keys(a.rows[0]).sort(), ["department", "email", "email2", "name", "phone", "title"]);
  assert.equal(new Set(a.rows.map((r) => r.email)).size, 50);
  for (let i = 0; i < 3; i++) assert.deepEqual(search(g, "総務課").rows, a.rows);
  // 番号順（キャッシュのチャンクを連結した並び）で最初の 50 人
  const ordered = chunkKeys(g).map((k) => k.split("|")).sort((x, y) => Number(x[2]) - Number(y[2]))
    .flatMap((p) => JSON.parse(g.env.cache.get(p.join("|"))));
  assert.equal(ordered.length, 250);
  assert.deepEqual(a.rows.map((r) => r.email), ordered.filter((r) => r[6] === "総務課").slice(0, 50).map((r) => r[3]));
  const small = search(g, "企画課");
  assert.equal(small.total, 40);
  assert.equal(small.rows.length, 40);
  assert.deepEqual(sorted(small.rows.map((r) => r.email)), sorted(rows.slice(0, 40).map((r) => r.email)));
  assert.equal(search(g, "存在しない").total, 0);
  assert.equal("remaining" in a, false, "残りの人数・回数は返さない");
  assert.equal("remaining" in search(g, "( )"), false);
  assert.equal(a.updatedAt, UPDATED);
});

test("番号の振り直しは構築のときだけ: 名簿は全員が入る並べ替え（欠け・重複なし）で、キャッシュが有効な間は同じ並び", () => {
  const rows = Array.from({ length: 40 }, (_, i) => person(i));
  const g = setup(rows);
  assert.equal(search(g, "s").total, 40);
  const first = chunkKeys(g).map((k) => g.env.cache.get(k)).sort().join("");
  for (let i = 0; i < 5; i++) search(g, "総務");
  assert.equal(chunkKeys(g).map((k) => g.env.cache.get(k)).sort().join(""), first);
  assert.equal(g.env.locks.script, 1, "構築は 1 回だけ（検索の間はロックを持たない）");
});

test("チャンクは 30,000 文字以下に分割され（本番の 100KB 制限に収まる）、数千人の名簿でも複数チャンクをまたいで正しく検索できる", () => {
  const N = 4000;
  const rows = Array.from({ length: N }, (_, i) => person(i, { department: `課${i % 40}`, title: "あ".repeat(30) }));
  const g = setup(rows);
  const r = search(g, "所属:^課7$ 氏名:名7$ or 氏名:名1007$");
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(sorted(r.rows.map((x) => x.email)), ["s1007@city.example.jp", "s7@city.example.jp"]);
  const keys = chunkKeys(g);
  assert.ok(keys.length > 5, `複数のチャンク: ${keys.length}`);
  assert.equal(keys.length, metaOf(g).chunks);
  assert.equal(metaOf(g).count, N);
  for (const k of keys) assert.ok(g.env.cache.get(k).length <= 30000, k);
  // 最後のチャンクの人も、先頭のチャンクの人も見つかる
  const ordered = keys.map((k) => k.split("|")).sort((x, y) => Number(x[2]) - Number(y[2])).flatMap((p) => JSON.parse(g.env.cache.get(p.join("|"))));
  assert.equal(ordered.length, N);
  const last = ordered[N - 1][3], first = ordered[0][3];
  assert.deepEqual(emails(g, `メール:^${last}$`), [last]);
  assert.deepEqual(emails(g, `メール:^${first}$`), [first]);
  assert.equal(search(g, "課5").total, 100 + 0, "課5 = 課5 の 100 人（課50 以降は無い）");
  for (const k of g.env.cache.keys()) assert.ok(k.length <= 250);
});

test("チャンクが 1 つ欠けたら（追い出し）作り直す。新しい gen になり、検索は成功する", () => {
  const rows = Array.from({ length: 4000 }, (_, i) => person(i, { title: "あ".repeat(30) }));
  const g = setup(rows);
  assert.equal(search(g, "s1@city").ok, true);
  const gen1 = metaOf(g).gen;
  assert.equal(g.env.locks.script, 1);
  g.env.cache.delete(chunkKeys(g)[2]);
  const r = search(g, "氏名:^氏5　名5$");
  assert.equal(r.ok, true);
  assert.deepEqual(r.rows.map((x) => x.email), ["s5@city.example.jp"]);
  assert.notEqual(metaOf(g).gen, gen1);
  assert.equal(g.env.locks.script, 2);
  // メットが追い出された場合も同じ
  g.env.cache.delete([...g.env.cache.keys()].find((k) => k.startsWith("adb.rosterMeta.v2|")));
  assert.equal(search(g, "s1@city").ok, true);
  assert.equal(g.env.locks.script, 3);
});

test("名簿の構築: 構築前にキャッシュを見直す（ロックの待ち中に別の実行が作ったなら作り直さない）。ロックが取れなければ TEMPORARY_ERROR（キャッシュがあれば不要）", () => {
  const g = setup(OLD);
  g.env.lockHeld = true; // 他の実行が構築中
  const busy = search(g, "総務");
  assert.deepEqual([busy.ok, busy.code, busy.rows, busy.total], [false, "TEMPORARY_ERROR", undefined, undefined]);
  assert.equal(g.env.cache.size, 0, "何も作らない");
  g.env.lockHeld = false;
  assert.equal(search(g, "総務").ok, true);
  g.env.lockHeld = true;
  assert.equal(search(g, "総務").ok, true, "キャッシュがあればロックは要らない");
  // ロックを取った後の見直し: tryLock の中で別の実行が作った体にする
  const g2 = setup(OLD);
  g2.set(`(function() {
    var real = LockService.getScriptLock;
    LockService.getScriptLock = function() {
      var l = real();
      var t = l.tryLock;
      l.tryLock = function(ms) { var ok = t(ms); globalThis.__otherBuild(); return ok; };
      return l;
    };
  })()`);
  let other = null;
  g2.context.__otherBuild = () => {
    if (other) return;
    other = "done";
    g2.context.AdbRosterBuild_(g2.context.AdbSheetConfig_());
  };
  assert.equal(search(g2, "総務").ok, true);
  assert.equal(g2.env.opened.length, 2, "別の実行の構築 1 回 + 自分のアクセス確認 1 回（自分では構築し直さない）");
});

test("該当なしの検索は回数に数えず、状態も書かない。ただし上限中は拒否する（0 件かどうかを教えない）", () => {
  const rows = Array.from({ length: 3000 }, (_, i) => person(i, { department: `課${Math.floor(i / 50)}` }));
  const g = setup(rows);
  let r = search(g, "存在しない");
  assert.deepEqual([r.ok, r.total, r.rows, left(g)], [true, 0, [], { people: 500, searches: 300 }]);
  assert.equal(g.env.userProps.get(QUOTA), undefined, "状態を書かない");
  assert.equal(g.env.userProps.get(PERIOD), undefined, "日・月の状態も書かない");
  r = search(g, "所属:^課0$");
  assert.deepEqual(left(g), { people: 450, searches: 299 });
  r = search(g, "存在しない");
  assert.deepEqual(left(g), { people: 450, searches: 299 }, "当たった後でも 0 件は数えない");
  for (let d = 1; d <= 9; d++) search(g, `所属:^課${d}$`); // 500 人に達して上限に
  r = search(g, "存在しない");
  assert.deepEqual([r.ok, r.code, r.total], [false, "SEARCH_LIMIT", undefined]);
});

test("adbGetSearchRemaining（コンソール用）: 窓・日・週・月の残りを返すだけで、数えず状態も書かない。窓が切れても日の分は戻らない", () => {
  const rows = Array.from({ length: 300 }, (_, i) => person(i, { department: `課${Math.floor(i / 50)}` }));
  const g = setup(rows);
  at(g, jst(2026, 12, 10, 9));
  const remaining = () => g.call("adbGetSearchRemaining");
  const full = { ok: true, people: 500, searches: 300, windowPeople: 500, dayPeople: 500, weekPeople: 2000, monthPeople: 2000 };
  assert.deepEqual(remaining(), full, "未検索なら上限いっぱい");
  assert.equal(g.env.userProps.has(QUOTA), false, "状態を書かない");
  assert.equal(g.env.userProps.has(PERIOD), false);
  search(g, "所属:^課0$");
  search(g, "所属:^課1$");
  const before = [g.env.userProps.get(QUOTA), g.env.userProps.get(PERIOD)];
  assert.deepEqual(remaining(), { ok: true, people: 400, searches: 298, windowPeople: 400, dayPeople: 400, weekPeople: 1900, monthPeople: 1900 });
  assert.deepEqual(remaining(), { ok: true, people: 400, searches: 298, windowPeople: 400, dayPeople: 400, weekPeople: 1900, monthPeople: 1900 }, "何度呼んでも数えない");
  assert.deepEqual([g.env.userProps.get(QUOTA), g.env.userProps.get(PERIOD)], before);
  g.env.timeShift += 21600 * 1000; // 窓の終わり（名簿キャッシュの失効）を過ぎる。同じ日の 15 時
  assert.deepEqual(remaining(), { ok: true, people: 400, searches: 300, windowPeople: 500, dayPeople: 400, weekPeople: 1900, monthPeople: 1900 });
});

test("500 人: 達した回は結果が返り、次から SEARCH_LIMIT（rows・total は返さない）。重複した人は数えない", () => {
  const rows = Array.from({ length: 3000 }, (_, i) => person(i, { department: `課${Math.floor(i / 50)}` }));
  const g = setup(rows);
  at(g, jst(2026, 12, 10, 9));
  let r;
  for (let d = 0; d < 9; d++) {
    r = search(g, `所属:^課${d}$`);
    assert.equal(r.ok, true);
    assert.equal(r.rows.length, 50);
    assert.equal(left(g).people, 500 - 50 * (d + 1));
  }
  assert.equal(left(g).people, 50);
  r = search(g, "所属:^課0$"); // 重複は数えない（回数は数える）
  assert.deepEqual(left(g), { people: 50, searches: 290 });
  assert.equal(period(g).dayPeople, 450, "重複は日の累計にも数えない");
  r = search(g, "所属:^課9$"); // 500 人目で達する。この回は返す
  assert.equal(r.ok, true);
  assert.equal(r.rows.length, 50);
  assert.deepEqual(left(g), { people: 0, searches: 289 });
  const q = quota(g);
  assert.equal(q.lockedUntil, q.windowEnd);
  assert.equal(q.windowEnd, metaOf(g).expireAt);
  assert.equal(seenCount(g), 500);
  r = search(g, "所属:^課1$");
  assert.equal(r.ok, false);
  assert.equal(r.code, "SEARCH_LIMIT");
  assert.match(r.error, /検索の上限に達しました。\d+\/\d+ \d\d:\d\d まで検索できません/);
  assert.equal(r.rows, undefined);
  assert.equal(r.total, undefined);
  assert.equal(search(g, "総務").code, "SEARCH_LIMIT", "どの検索も拒否");
  assert.equal(quota(g).calls, 11, "拒否は数えない");
});

test("499 人ならまだ続けて検索でき、500 人目に達した回で上限になる", () => {
  const dept = (i) => (i < 490 ? Math.floor(i / 49) : i < 499 ? 10 : 11);
  const rows = Array.from({ length: 500 }, (_, i) => person(i, { department: `課${dept(i)}` }));
  const g = setup(rows);
  at(g, jst(2026, 12, 10, 9));
  for (let d = 0; d <= 10; d++) assert.equal(search(g, `所属:^課${d}$`).ok, true);
  assert.equal(seenCount(g), 499);
  assert.equal(quota(g).lockedUntil, 0);
  assert.equal(search(g, "所属:^課1$").ok, true, "重複だけの検索はまだ通る");
  const r = search(g, "所属:^課11$");
  assert.equal(r.ok, true, "500 人目の回は返る");
  assert.equal(r.rows.length, 1);
  assert.equal(search(g, "所属:^課1$").code, "SEARCH_LIMIT");
});

test("300 回: 300 回目は返り、301 回目は拒否。窓の終わり（名簿キャッシュの失効）を過ぎるとリセットされる", () => {
  const g = setup(OLD);
  at(g, jst(2026, 12, 10, 9));
  let r;
  for (let i = 1; i <= 299; i++) { r = search(g, alt(i)); assert.equal(r.ok, true); }
  assert.deepEqual(left(g), { people: 498, searches: 1 });
  r = search(g, alt(300));
  assert.equal(r.ok, true, "300 回目は返る");
  assert.deepEqual(left(g), { people: 498, searches: 0 });
  assert.equal(search(g, alt(301)).code, "SEARCH_LIMIT");
  assert.equal(search(g, alt(300)).ok, true, "直前と同じ検索語（ページ送り）は回数の上限で止めない");
  assert.equal(search(g, "").ok, true, "空の検索は状態を読むだけ");
  // 窓の終わりを過ぎる（名簿のキャッシュも切れて作り直される）
  g.env.timeShift += 21600 * 1000;
  r = search(g, "総務");
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(left(g), { people: 498, searches: 299 });
  assert.equal(quota(g).lockedUntil, 0);
});

test("lockedUntil / windowEnd を過ぎると、名簿の gen が同じでも窓はリセットされる", () => {
  const g = setup(OLD);
  for (let i = 0; i < 300; i++) search(g, alt(i));
  assert.equal(search(g, "総務課").code, "SEARCH_LIMIT", "直前（総務）と違う検索語は止める");
  const q = quota(g);
  g.env.userProps.set(QUOTA, JSON.stringify({ ...q, windowEnd: Date.now() - 1, lockedUntil: Date.now() - 1 }));
  const r = search(g, "総務");
  assert.equal(r.ok, true);
  assert.deepEqual(left(g), { people: 498, searches: 299 });
  assert.equal(quota(g).windowEnd, metaOf(g).expireAt);
});

test("窓の途中で名簿が作り直されても（gen が変わる・番号が振り直される）同じ人は 1 人と数える（メールアドレスのハッシュで数える）", () => {
  const rows = Array.from({ length: 400 }, (_, i) => person(i, { department: `課${Math.floor(i / 50)}` }));
  const g = setup(rows);
  at(g, jst(2026, 12, 10, 9));
  search(g, "所属:^課0$");
  assert.equal(left(g).people, 450);
  const windowEnd = quota(g).windowEnd;
  const gen1 = metaOf(g).gen;
  g.env.cache.delete(chunkKeys(g)[0]); // 追い出し → 作り直し（番号が振り直される）
  const r = search(g, "所属:^課0$");
  assert.equal(r.ok, true);
  assert.notEqual(gen1, metaOf(g).gen);
  const q = quota(g);
  assert.equal(q.carried, 0);
  assert.equal(seenCount(g), 50, "同じ人は番号が変わっても数えない");
  assert.equal(left(g).people, 450);
  assert.equal(period(g).dayPeople, 50, "日の累計にも数えない");
  assert.equal(q.windowEnd, windowEnd, "窓は続く");
  assert.equal(left(g).searches, 299, "直前と同じ検索語は回数に数えない");
  g.env.cache.delete(chunkKeys(g)[0]);
  search(g, "所属:^課1$");
  assert.equal(left(g).people, 400, "新しい人だけ数える");
});

test("人の印はメールアドレス（大文字・小文字を問わない）のハッシュで、アドレスそのものは保存しない。名簿の重複行も 1 人", () => {
  const rows = [person(1), { ...person(2), email: "S1@City.Example.jp", name: "別名　太郎" }, person(3)];
  const g = setup(rows, { props: { ADB_SHARED_SHEET_URL: URL, ADB_ROSTER_EMAIL_FILTER: "*" } });
  const r = search(g, "氏名:氏1 or 氏名:別名 or 氏名:氏3");
  assert.equal(r.rows.length, 3);
  assert.equal(seenCount(g), 2, "同じアドレスの 2 行は 1 人");
  const stored = [...g.env.userProps.values()].join("\n");
  assert.ok(!/@|city\.example/i.test(stored), "アドレスを保存しない");
  assert.match(seenOf(g), /^[A-Za-z0-9+/]{16}$/);
});

test("1,000 人を超える窓の印は複数の値に分けて保存し、窓が変わって少なくなれば余った値を消す。旧形式（v1）は人数だけ持ち越して消す", () => {
  const rows = Array.from({ length: 2500 }, (_, i) => person(i, { department: `課${Math.floor(i / 100)}` }));
  const g = setup(rows, { props: { ADB_SHARED_SHEET_URL: URL, ADB_SEARCH_MAX_ROWS: "100", ADB_SEARCH_WINDOW_MAX_PEOPLE: "inf", ADB_SEARCH_DAY_MAX_PEOPLE: "100000", ADB_SEARCH_WEEK_MAX_PEOPLE: "100000", ADB_SEARCH_MONTH_MAX_PEOPLE: "100000" } });
  at(g, jst(2026, 12, 10, 9));
  for (let d = 0; d < 25; d++) assert.equal(search(g, `所属:^課${d}$`).ok, true);
  assert.equal(seenCount(g), 2500);
  assert.deepEqual([g.env.userProps.get(SEEN + 0).length, g.env.userProps.get(SEEN + 1).length, g.env.userProps.get(SEEN + 2).length], [8000, 8000, 4000]);
  assert.ok(Math.max(...[...g.env.userProps.values()].map((v) => v.length)) <= 8000, "1 値 9KB に収まる");
  assert.equal(search(g, "所属:^課3$").ok, true);
  assert.equal(seenCount(g), 2500, "分けて保存した印も重複として数えない");
  g.env.timeShift += 21600 * 1000; // 窓の終わり
  assert.equal(search(g, "所属:^課0$").ok, true);
  assert.equal(seenCount(g), 100);
  assert.deepEqual([g.env.userProps.has(SEEN + 1), g.env.userProps.has(SEEN + 2)], [false, false], "余った値は消す");
  // 旧形式: 番号で数えた窓は、人数を carried に持ち越して消す（枠は戻らない）
  const g2 = setup(OLD);
  const now = Date.now();
  g2.env.userProps.set(LEGACY_QUOTA, JSON.stringify({ windowEnd: now + 3600 * 1000, gen: "x", nums: [1, 2, 3], carried: 10, calls: 5, lockedUntil: 0 }));
  assert.deepEqual(g2.call("adbGetSearchRemaining").windowPeople, 487);
  assert.equal(search(g2, "総務").ok, true);
  assert.deepEqual([quota(g2).carried, quota(g2).calls, seenCount(g2), g2.env.userProps.has(LEGACY_QUOTA)], [13, 6, 2, false]);
  assert.equal(quota(g2).windowEnd, now + 3600 * 1000, "旧形式の窓を続ける");
});

test("1 日 500 人: 窓が変わっても日の累計は残り、達したら翌日 0 時まで拒否。翌日は 0 から", () => {
  const rows = Array.from({ length: 3000 }, (_, i) => person(i, { department: `課${Math.floor(i / 50)}` }));
  const g = setup(rows);
  at(g, jst(2026, 12, 10, 9));
  for (let d = 0; d < 8; d++) assert.equal(search(g, `所属:^課${d}$`).ok, true);
  assert.deepEqual(period(g), { day: "2026-12-10", dayPeople: 400, week: "2026-12-07", weekPeople: 400, month: "2026-12", monthPeople: 400 });
  g.env.timeShift += 21600 * 1000; // 15 時。窓は切れたが同じ日
  assert.equal(search(g, "所属:^課8$").ok, true);
  assert.equal(left(g).people, 450, "窓は新しい");
  let r = search(g, "所属:^課9$"); // 日の累計が 500 に達する回。この回は返す
  assert.equal(r.ok, true);
  assert.equal(r.rows.length, 50);
  assert.equal(quota(g).lockedUntil, 0, "窓の上限にはまだ達していない");
  r = search(g, "所属:^課10$");
  assert.deepEqual([r.ok, r.code, r.rows, r.total], [false, "SEARCH_LIMIT", undefined, undefined]);
  assert.match(r.error, /12\/11 00:00 まで検索できません/);
  assert.equal(search(g, "存在しない").code, "SEARCH_LIMIT", "上限中は 0 件の検索も拒否");
  const rem = g.call("adbGetSearchRemaining");
  assert.deepEqual([rem.people, rem.dayPeople, rem.windowPeople, rem.monthPeople], [0, 0, 400, 1500]);
  at(g, jst(2026, 12, 11, 0, 1)); // 翌日
  r = search(g, "所属:^課10$");
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(period(g), { day: "2026-12-11", dayPeople: 50, week: "2026-12-07", weekPeople: 550, month: "2026-12", monthPeople: 550 });
});

test("1 か月 2,000 人: 達したら翌月 1 日 0 時まで拒否。月・日が変わった保存値は 0 から数え直す", () => {
  const rows = Array.from({ length: 3000 }, (_, i) => person(i, { department: `課${Math.floor(i / 50)}` }));
  const g = setup(rows);
  at(g, jst(2026, 12, 10, 9));
  g.env.userProps.set(PERIOD, JSON.stringify({ day: "2026-12-10", dayPeople: 0, month: "2026-12", monthPeople: 1990 }));
  let r = search(g, "所属:^課0$"); // 2,000 人を超える回は返さず、数えない
  assert.deepEqual([r.ok, r.code, r.rows], [false, "SEARCH_LIMIT_EXCEEDED", undefined]);
  assert.match(r.error, /あと 10 人まで表示できます/);
  assert.equal(period(g).monthPeople, 1990);
  r = search(g, Array.from({ length: 10 }, (_, i) => `氏名:^氏${i}\\s`).join(" or ")); // 10 人でちょうど 2,000 人。この回は返す
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.rows.length, 10);
  assert.equal(period(g).monthPeople, 2000);
  r = search(g, "所属:^課1$");
  assert.equal(r.code, "SEARCH_LIMIT");
  assert.match(r.error, /1\/1 00:00 まで検索できません/);
  assert.equal(g.call("adbGetSearchRemaining").monthPeople, 0);
  at(g, jst(2027, 1, 1, 0, 1)); // 翌月
  r = search(g, "所属:^課1$");
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(period(g), { day: "2027-01-01", dayPeople: 50, week: "2026-12-28", weekPeople: 50, month: "2027-01", monthPeople: 50 });
  // 古い日・月の保存値（上限いっぱい）は数え直す。壊れた保存値も 0 から
  const g2 = setup(rows);
  at(g2, jst(2026, 12, 10, 9));
  g2.env.userProps.set(PERIOD, JSON.stringify({ day: "2026-12-09", dayPeople: 500, month: "2026-11", monthPeople: 2000 }));
  assert.equal(search(g2, "所属:^課0$").ok, true);
  assert.deepEqual(period(g2), { day: "2026-12-10", dayPeople: 50, week: "2026-12-07", weekPeople: 50, month: "2026-12", monthPeople: 50 });
  g2.env.userProps.set(PERIOD, "{壊れた");
  assert.equal(search(g2, "所属:^課1$").ok, true);
  assert.equal(period(g2).dayPeople, 50);
});

test("1 週 2,000 人（月曜 0 時区切り）: 日・月が変わっても週の累計は残り、達したら翌週の月曜 0 時まで拒否。翌週は 0 から", () => {
  const rows = Array.from({ length: 3000 }, (_, i) => person(i, { department: `課${Math.floor(i / 50)}` }));
  const g = setup(rows);
  at(g, jst(2027, 1, 1, 9)); // 金曜（週は 2026-12-28 の月曜から）
  g.env.userProps.set(PERIOD, JSON.stringify({ day: "2026-12-31", dayPeople: 500, week: "2026-12-28", weekPeople: 1960, month: "2026-12", monthPeople: 1960 }));
  let r = search(g, "所属:^課0$"); // 日・月は変わって 0 から、週は 1,960 人。50 人は超えるので返さない
  assert.deepEqual([r.ok, r.code], [false, "SEARCH_LIMIT_EXCEEDED"]);
  assert.match(r.error, /あと 40 人まで表示できます/);
  r = search(g, Array.from({ length: 40 }, (_, i) => `氏名:^氏${i}\\s`).join(" or ")); // ちょうど 2,000 人。この回は返す
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(period(g), { day: "2027-01-01", dayPeople: 40, week: "2026-12-28", weekPeople: 2000, month: "2027-01", monthPeople: 40 });
  r = search(g, "所属:^課1$");
  assert.equal(r.code, "SEARCH_LIMIT");
  assert.match(r.error, /1\/4 00:00 まで検索できません/, "翌週の月曜 0 時");
  const rem = g.call("adbGetSearchRemaining");
  assert.deepEqual([rem.people, rem.weekPeople, rem.dayPeople], [0, 0, 460]);
  at(g, jst(2027, 1, 3, 23, 59)); // 日曜はまだ同じ週
  assert.equal(search(g, "所属:^課1$").code, "SEARCH_LIMIT");
  at(g, jst(2027, 1, 4, 0, 1)); // 月曜
  r = search(g, "所属:^課1$");
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(period(g), { day: "2027-01-04", dayPeople: 50, week: "2027-01-04", weekPeople: 50, month: "2027-01", monthPeople: 90 });
});

test("時限付きリセットキー adbResetSearchQuota: ADB_SEARCH_RESET_KEYS（JSON）のキーなら窓・日・週・月の人数と回数をすべて 0 に。期限切れ・違うキー・未設定は無効", () => {
  const rows = Array.from({ length: 3000 }, (_, i) => person(i, { department: `課${Math.floor(i / 50)}` }));
  const KEYS = { "himitsu-2026": "2026-12-20", "kigen-ari-key": "2026-12-21 18:00", short: "2027-01-01", "bad-date-key": "2026-02-30", "not-string-key": 1 };
  const g = setup(rows, { props: { ADB_SHARED_SHEET_URL: URL, ADB_SEARCH_RESET_KEYS: JSON.stringify(KEYS) } });
  at(g, jst(2026, 12, 10, 9));
  for (let d = 0; d < 10; d++) assert.equal(search(g, `所属:^課${d}$`).ok, true);
  assert.equal(search(g, "所属:^課10$").code, "SEARCH_LIMIT", "日の 500 人で止まる");
  const reset = (k) => g.call("adbResetSearchQuota", k);
  for (const bad of ["違うキー", "", "   ", null, 123, "x".repeat(2000), "short", "bad-date-key", "not-string-key"]) {
    assert.deepEqual([reset(bad).ok, reset(bad).code], [false, "RESET_KEY_INVALID"], String(bad));
  }
  assert.equal(g.env.props.has("ADB_SEARCH_RESET_USED"), false, "無効なキーでは何も書かない");
  assert.equal(search(g, "所属:^課10$").code, "SEARCH_LIMIT", "違うキーでは戻らない");
  assert.deepEqual(reset(" himitsu-2026 "), { ok: true });
  const keys = [...g.env.userProps.keys()];
  assert.ok(!keys.some((k) => k === QUOTA || k === PERIOD || k.startsWith(SEEN)), "記録を消す");
  assert.deepEqual(g.call("adbGetSearchRemaining"), { ok: true, people: 500, searches: 300, windowPeople: 500, dayPeople: 500, weekPeople: 2000, monthPeople: 2000 });
  assert.equal(search(g, "所属:^課10$").ok, true, "また検索できる");
  assert.ok(!g.env.props.get("ADB_SEARCH_RESET_USED").includes("himitsu"), "使用済みの記録にキーそのものは書かない");
  assert.deepEqual([reset("himitsu-2026").ok, reset("himitsu-2026").code], [false, "RESET_KEY_USED"], "同じ人でも 2 回目は使えない");
  // 期限: 日付だけならその日の終わりまで。時刻つきはその時刻まで
  at(g, jst(2026, 12, 21, 0, 0));
  g.env.props.set("ADB_SEARCH_RESET_KEYS", JSON.stringify({ ...KEYS, "himitsu-2026": "2026-12-25", "next-day-key": "2026-12-20" }));
  assert.equal(reset("next-day-key").code, "RESET_KEY_INVALID", "日付だけの期限はその日の終わりまで");
  assert.equal(reset("himitsu-2026").code, "RESET_KEY_USED", "期限を延ばしても使ったキーは使えない");
  at(g, jst(2026, 12, 21, 18, 0));
  assert.equal(reset("kigen-ari-key").code, "RESET_KEY_INVALID", "期限ちょうどで無効");
  // 未設定・JSON でない・配列
  for (const raw of [undefined, "", "{壊れた", "[\"himitsu-2026\"]", "\"x\""]) {
    if (raw === undefined) g.env.props.delete("ADB_SEARCH_RESET_KEYS"); else g.env.props.set("ADB_SEARCH_RESET_KEYS", raw);
    assert.equal(reset("kigen-ari-key").code, "RESET_KEY_INVALID", String(raw));
  }
  const exp = g.context.AdbSearchResetExpires_;
  assert.equal(exp("2026-12-20"), jst(2026, 12, 21, 0, 0));
  assert.equal(exp("２０２６/１２/２０ ９:３０"), jst(2026, 12, 20, 9, 30), "全角・スラッシュも可");
});

test("リセットキーはシステム全体で 1 回: 誰かが使えば、ほかの人も使えない。スクリプトロックが取れなければ TEMPORARY_ERROR で何もしない", () => {
  const props = { ADB_SHARED_SHEET_URL: URL, ADB_SEARCH_RESET_KEYS: JSON.stringify({ "shared-key-01": "2099-12-31", "shared-key-02": "2099-12-31" }) };
  const a = setup(OLD, { props });
  assert.equal(search(a, "総務").ok, true);
  assert.deepEqual(a.call("adbResetSearchQuota", "shared-key-01"), { ok: true });
  // 別の利用者（UserProperties は別、スクリプトプロパティは共有）
  const b = setup(OLD, { props: Object.fromEntries(a.env.props) });
  assert.equal(search(b, "総務").ok, true);
  assert.equal(b.call("adbResetSearchQuota", "shared-key-01").code, "RESET_KEY_USED");
  assert.equal(b.env.userProps.has(QUOTA), true, "使えなければ記録は消さない");
  b.env.lockHeld = true;
  assert.equal(b.call("adbResetSearchQuota", "shared-key-02").code, "TEMPORARY_ERROR");
  assert.equal(b.env.userProps.has(QUOTA), true);
  b.env.lockHeld = false;
  assert.deepEqual(b.call("adbResetSearchQuota", "shared-key-02"), { ok: true });
  assert.equal(b.env.userProps.has(QUOTA), false);
  assert.equal(Object.keys(JSON.parse(b.env.props.get("ADB_SEARCH_RESET_USED"))).length, 2);
  // 1 年より前に使った記録は、設定から消えたキーの分だけ消す
  const used = JSON.parse(b.env.props.get("ADB_SEARCH_RESET_USED"));
  const old = Date.now() - 400 * 24 * 3600 * 1000;
  b.env.props.set("ADB_SEARCH_RESET_USED", JSON.stringify({ ...Object.fromEntries(Object.keys(used).map((k) => [k, old])), "gone-key-hash1": old }));
  b.env.props.set("ADB_SEARCH_RESET_KEYS", JSON.stringify({ "shared-key-01": "2099-12-31", "shared-key-03": "2099-12-31" }));
  assert.deepEqual(b.call("adbResetSearchQuota", "shared-key-03"), { ok: true });
  const after = JSON.parse(b.env.props.get("ADB_SEARCH_RESET_USED"));
  assert.equal(Object.keys(after).length, 2, "設定に残る shared-key-01 と、今使った shared-key-03");
  assert.equal(b.call("adbResetSearchQuota", "shared-key-01").code, "RESET_KEY_USED");
});

test("入力の検証: 4096 バイト超・文字列でない query は QUERY_TOO_LONG。rows・total は返さず、状態も書かない", () => {
  const g = setup(OLD);
  const bad = [search(g, "a".repeat(4097)), search(g, "あ".repeat(1366)), search(g, 123), search(g, null), search(g, undefined), g.call("adbSearchStaff"), g.call("adbSearchStaff", null)];
  for (const r of bad) {
    assert.equal(r.ok, false);
    assert.equal(r.code, "QUERY_TOO_LONG");
    assert.equal(r.rows, undefined);
    assert.equal(r.total, undefined);
  }
  assert.equal(g.env.userProps.has(QUOTA), false);
  assert.equal(g.env.cache.size, 0, "検証に落ちたら名簿も読まない");
  assert.equal(search(g, "a".repeat(4096)).ok, true, "ちょうど 4096 バイトは通る");
  assert.equal(search(g, "あ".repeat(1365)).ok, true);
});

test("ユーザーロックが取れなければ TEMPORARY_ERROR で行を返さず、数えない。取れるようになれば通る", () => {
  const g = setup(OLD);
  g.env.userLockHeld = true;
  const r = search(g, "総務");
  assert.deepEqual([r.ok, r.code, r.rows, r.total], [false, "TEMPORARY_ERROR", undefined, undefined]);
  assert.equal(g.env.userProps.has(QUOTA), false);
  g.env.userLockHeld = false;
  search(g, "総務");
  assert.equal(left(g).searches, 299);
  assert.equal(g.env.userLockHeld, false, "ロックは解放される");
});

test("状態を書けなければ（UserProperties が失敗）行を返さない。拒否や失敗でもロックを解放する", () => {
  const g = setup(OLD);
  g.set(`PropertiesService.getUserProperties = (function(real) { return function() { var p = real(); p.setProperty = function() { throw new Error("quota"); }; return p; }; })(PropertiesService.getUserProperties)`);
  const r = search(g, "総務");
  assert.equal(r.ok, false);
  assert.equal(r.rows, undefined);
  assert.equal(r.total, undefined);
  assert.equal(g.env.userLockHeld, false);
});

test("アクセス確認: スクリプトキャッシュは共有なので、シートを開けない利用者は SHEET_UNREADABLE（利用者ごと・gen ごとに 1 回）", () => {
  const g = setup(OLD);
  assert.equal(search(g, "総務").ok, true, "構築した人は確認済み");
  assert.equal(g.env.userCache.get("adb.rosterAccess.v1"), metaOf(g).gen);
  g.env.openFails = true;
  assert.equal(search(g, "総務").ok, true, "確認済みの gen は開き直さない");
  // 別の利用者（UserCache が空）: 開けないなら拒否
  g.env.userCache.clear();
  const r = search(g, "総務");
  assert.deepEqual([r.ok, r.code, r.rows, r.total], [false, "SHEET_UNREADABLE", undefined, undefined]);
  assert.equal(quota(g).calls, 1, "拒否は数えない（同じ検索語の 2 回目も数えない）");
  g.env.openFails = false;
  assert.equal(search(g, "総務").ok, true);
  assert.equal(g.env.userCache.get("adb.rosterAccess.v1"), metaOf(g).gen);
  // gen が変わったら確認し直す
  g.env.openFails = true;
  g.env.cache.delete(chunkKeys(g)[0]);
  assert.equal(search(g, "総務").code, "SHEET_UNREADABLE", "作り直し（gen が変わる）にはシートを読む権限が要る");
  // 空の検索でも確認する
  const g2 = setup(OLD);
  search(g2, "総務");
  g2.env.userCache.clear();
  g2.env.openFails = true;
  assert.equal(search(g2, "").code, "SHEET_UNREADABLE");
});

test("ScriptCache に利用者由来のキーを書かない（名簿のメタ・チャンクと、シートのメタだけ）。UserCache の期限は名簿の失効まで", () => {
  const g = setup(Array.from({ length: 500 }, (_, i) => person(i)));
  search(g, "総務");
  search(g, "氏名:ユニーク検索語");
  for (const k of g.env.cache.keys()) assert.ok(/^adb\.(rosterMeta\.v2\||roster\.v2\||sheetMeta\.v1\|)/.test(k), k);
  assert.ok(![...g.env.cache.keys()].some((k) => k.includes("ユニーク") || k.includes("user@")));
  const metaKey = [...g.env.cache.keys()].find((k) => k.startsWith("adb.rosterMeta.v2|"));
  const chunkExp = Math.min(...chunkKeys(g).map((k) => g.env.cacheExp.get(k)));
  assert.ok(g.env.cacheExp.get(metaKey) < chunkExp, "メタが先に切れる");
  assert.ok(chunkExp - g.env.cacheExp.get(metaKey) >= 59000);
  assert.ok(Math.abs(metaOf(g).expireAt - g.env.cacheExp.get(metaKey)) < 2000, "expireAt = メタの失効時刻");
  assert.ok(g.env.userCacheExp.get("adb.rosterAccess.v1") <= metaOf(g).expireAt + 1000);
});

test("シートの問題: URL 未設定・空・s/t の人がいない・形式違い。エラーには rows も total も無い", () => {
  const cases = [
    [loadGas({ props: {} }), "SHEET_NOT_CONFIGURED"],
    [(() => { const g = loadGas({ props: { ADB_SHARED_SHEET_URL: URL } }); g.env.ss.addSheet("職員情報"); return g; })(), "SHEET_EMPTY"],
    [setup([]), "SHEET_EMPTY"],
    [setup([person(1, { email: "x1@city.example.jp" })]), "SHEET_EMPTY"],
    [(() => { const g = loadGas({ props: { ADB_SHARED_SHEET_URL: URL } }); g.env.ss.addSheet("職員情報", [["日付", "x"], ["氏名"], ["a"]]); return g; })(), "SHEET_FORMAT"],
  ];
  for (const [g, code] of cases) {
    const r = search(g, "総務");
    assert.deepEqual([r.ok, r.code, r.rows, r.total], [false, code, undefined, undefined], code);
    assert.equal(g.env.cache.has("adb.rosterMeta.v2|"), false);
    assert.equal(g.env.lockHeld, false, "ロックを解放する");
  }
  const g = loadGas({ props: { ADB_SHARED_SHEET_URL: URL } });
  g.env.openFails = true;
  assert.equal(search(g, "総務").code, "SHEET_UNREADABLE");
  const g2 = setup(OLD);
  g2.env.cacheFails = true;
  assert.equal(search(g2, "総務").code, "TEMPORARY_ERROR", "キャッシュに入れられなければ検索できない（行も返さない）");
});

test("名簿の保存は 1 値 100KB・キー 250 文字の制限に収まる（偽のキャッシュは超えると例外）", () => {
  const g = setup(Array.from({ length: 3000 }, (_, i) => person(i, { name: "名".repeat(80), department: "部".repeat(60) })));
  assert.equal(search(g, "総務").ok, true);
  const longUrl = URL + "?" + "x".repeat(400);
  const g2 = loadGas({ props: { ADB_SHARED_SHEET_URL: longUrl, ADB_SHARED_SHEET_NAME: "職員情報" }, active: "u@city.example.jp" });
  g2.env.ss.addSheet("職員情報", gridOf(OLD));
  assert.equal(search(g2, "総務").ok, true, "URL が長くてもキーは 240 文字に切る");
});

test("公開関数の監査: 末尾 _ の無いグローバル関数は想定どおりで、名簿全件・鍵の RPC は無い", () => {
  const dir = path.dirname(gasFile("Code.gs"));
  const files = fs.readdirSync(dir).filter((n) => n.endsWith(".gs"));
  assert.ok(!files.includes("localKey.gs"));
  const pub = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    for (const m of src.matchAll(/^function\s+([A-Za-z0-9_$]+)\s*\(/gm)) if (!m[1].endsWith("_")) pub.push(m[1]);
    for (const m of src.matchAll(/^(?:var|let|const)\s+([A-Za-z0-9_$]+)\s*=\s*(?:function|\()/gm)) if (!m[1].endsWith("_")) pub.push(m[1]);
  }
  assert.deepEqual(sorted(pub), sorted([
    "doGet", "adbSearchStaff", "adbGetSearchRemaining", "adbResetSearchQuota", "adbGetSharedSheetInfo", "adbGetFavoriteSearches", "adbSaveFavoriteSearches", "adbDismissNotice",
  ]));
  const g = loadGas({});
  for (const name of ["adbGetSharedSheetChunk", "adbGetKekRing", "adbBeginKekRotation", "adbCommitKekRotation"]) assert.equal(typeof g.context[name], "undefined", name);
  const all = files.map((n) => fs.readFileSync(path.join(dir, n), "utf8")).join("\n");
  assert.ok(!/__ADB_KEK__|localKek/.test(all));
});

test("窓 500 人を超える検索は結果を返さず（SEARCH_LIMIT_EXCEEDED）、数えない。重複を除いて超えなければ返す", () => {
  const rows = Array.from({ length: 3000 }, (_, i) => person(i, { department: `課${Math.floor(i / 50)}` }));
  const g = setup(rows);
  at(g, jst(2026, 12, 10, 9));
  for (let d = 0; d < 9; d++) assert.equal(search(g, `所属:^課${d}$`).ok, true);
  const names = (from, n) => Array.from({ length: n }, (_, i) => `氏名:^氏${from + i}\\s`).join(" or ");
  assert.equal(search(g, names(450, 30)).ok, true); // 480 人
  const r = search(g, "所属:^課9$"); // 課9 は 450〜499。新しいのは 20 人で、ちょうど 500 人になるので返す
  assert.equal(r.ok, true);
  assert.equal(seenCount(g), 500);
  // 別の窓で 480 人まで使い、新しい 50 人の検索は超えるので返さない
  const g2 = setup(rows);
  at(g2, jst(2026, 12, 10, 9));
  for (let d = 0; d < 9; d++) search(g2, `所属:^課${d}$`);
  search(g2, names(450, 30));
  const saved = [g2.env.userProps.get(QUOTA), g2.env.userProps.get(PERIOD)];
  const over = search(g2, "所属:^課10$");
  assert.deepEqual([over.ok, over.code, over.rows, over.total], [false, "SEARCH_LIMIT_EXCEEDED", undefined, undefined]);
  assert.match(over.error, /あと 20 人まで表示できます/);
  assert.deepEqual([g2.env.userProps.get(QUOTA), g2.env.userProps.get(PERIOD)], saved, "数えず、状態も書かない");
  assert.equal(search(g2, "所属:^課0$").ok, true, "重複だけなら返す");
  assert.equal(search(g2, names(480, 20)).ok, true, "ちょうど 500 人までは返す");
  assert.equal(search(g2, "所属:^課0$").code, "SEARCH_LIMIT", "達した後は止まる");
});

test("名簿の絞り込み ADB_ROSTER_EMAIL_FILTER: 既定は s/t 始まり。上書き・\"*\"（全角も）で絞り込まない・不正な値は既定。変えるとキャッシュを作り直す", () => {
  const rows = [person(1), { ...person(2), email: "x2@city.example.jp" }, { ...person(3), email: "T3@city.example.jp" }, { ...person(4), email: "" }];
  const all = "氏名:氏";
  const g = setup(rows);
  assert.equal(search(g, all).total, 2, "既定は s/t 始まり（大文字も）");
  const gen1 = metaOf(g).gen;
  g.env.props.set("ADB_ROSTER_EMAIL_FILTER", "*");
  assert.equal(search(g, all).total, 3, "\"*\" は絞り込まない（主メールが空の人は除く）");
  assert.notEqual(metaOf(g).gen, gen1, "設定が変わったら作り直す");
  assert.equal(metaOf(g).emailFilter, "*");
  g.env.props.set("ADB_ROSTER_EMAIL_FILTER", "＊");
  const gen2 = metaOf(g).gen;
  assert.equal(search(g, all).total, 3, "全角の ＊ も同じ");
  assert.equal(metaOf(g).gen, gen2, "解決後の値が同じなら作り直さない");
  g.env.props.set("ADB_ROSTER_EMAIL_FILTER", "^x");
  assert.deepEqual(emails(g, all), ["x2@city.example.jp"]);
  g.env.props.set("ADB_ROSTER_EMAIL_FILTER", "(壊れた");
  assert.equal(search(g, all).total, 2, "不正な正規表現は既定");
  assert.equal(metaOf(g).emailFilter, "^[st]");
  const gen3 = metaOf(g).gen;
  g.env.props.set("ADB_ROSTER_EMAIL_FILTER", "  ");
  search(g, all);
  assert.equal(metaOf(g).gen, gen3, "空は既定（不正値と同じ解決後の値なので作り直さない）");
  g.env.props.set("ADB_ROSTER_EMAIL_FILTER", "^z");
  assert.equal(search(g, all).code, "SHEET_EMPTY", "誰も残らなければ SHEET_EMPTY");
});

test("正規化済みの列を構築時に持つ: 構築直後とキャッシュから読んだ後で結果が同じ。null・数値のセルも検索できる", () => {
  const rows = [
    person(1, { name: "ﾀﾅｶ ｲﾁﾛｳ", family: "", given: "", department: "ＳＯＵＭＵ課", title: "カカリチョウ" }),
    person(2, { name: "鈴木 次郎", phone: 1234, title: null }),
    person(3, { name: "佐藤 三郎" }),
  ];
  // null・数値のセル（シートを経由すると文字列になるので、前処理を直接呼んで確かめる）。JSON の往復（キャッシュ）でも同じ
  {
    const c = setup(OLD).context;
    const built = c.AdbPrepareRosterRows_([{ name: "ｽｽﾞｷ", family: "", given: "", email: "s9@x.jp", emails: ["s9@x.jp"], phone: 1234, department: null, title: 0 }]);
    for (const row of [built[0], JSON.parse(JSON.stringify(built[0]))]) {
      const idx = Array.from(c.AdbRosterIndexed_(row));
      assert.deepEqual(idx, ["すずき", "すずき", "", "s9@x.jp", "", "1234", "", "0"]);
    }
  }
  const queries = ["たなか", "soumu", "所属:ｓｏｕｍｕ", "役職:かかりちょう", "tel:1234", "佐藤", "s2@"];
  const g = setup(rows);
  const first = queries.map((q) => emails(g, q)); // 1 回目は構築直後の行
  const fresh = setup(rows);
  search(fresh, "佐藤"); // 構築
  const cached = queries.map((q) => emails(fresh, q)); // キャッシュから読んだ行
  assert.deepEqual(first, cached);
  assert.deepEqual(first, [["s1@city.example.jp"], ["s1@city.example.jp"], ["s1@city.example.jp"], ["s1@city.example.jp"], ["s2@city.example.jp"], ["s3@city.example.jp"], ["s2@city.example.jp"]]);
  const r = search(g, "鈴木");
  assert.equal(r.rows[0].name, "鈴木 次郎", "返す行は原文（正規化済みの列は返さない）");
  assert.equal(Object.keys(r.rows[0]).length, 6);
});

test("正規表現の暴走対策: 危ない形は文字どおりの一致になり、安全な形は正規表現のまま。走査の時間を超えたら SEARCH_TIMEOUT（数えない）", () => {
  const g = setup(OLD);
  const risky = (s) => g.call("AdbSearchRegexIsRisky_", s);
  for (const s of [".?".repeat(60) + "z$", "a{0,30}".repeat(8) + "z", "[^](.+)+$z", "[^](.+)+$z|]", "[](a+)+", ".?.?.?.?z", "(a+)+$", "(a|aa)*", "(.*a){20}", ".*.*.*.*x", "((a+))+", "(?:a*)*", "(a)\\1", "(?<n>a)\\k<n>", "a".repeat(201), "(\\d+-)+\\d+"]) assert.equal(risky(s), true, s);
  for (const s of ["総務", "^田中", "(総務|企画)課", "a.*b", "\\d+-\\d+", "[a-z]+@", "(ab){3}", "(a|b)?", "[(+]+", "\\(a+\\)+", "\\d{3,4}-\\d+", "[^]a", "[]"]) assert.equal(risky(s), false, s);
  assert.deepEqual(emails(g, "所属:(総務|企画)課"), [E1, E2, E3], "安全な正規表現はそのまま");
  assert.deepEqual(emails(g, "(a+)+$"), [], "危ない形は文字どおり（該当なし）");
  const before = g.env.userProps.get(QUOTA);
  g.set("ADB_SEARCH_TIME_BUDGET_MS = -1");
  const r = search(g, "総務");
  assert.deepEqual([r.ok, r.code, r.rows, r.total], [false, "SEARCH_TIMEOUT", undefined, undefined]);
  assert.equal(g.env.userProps.get(QUOTA), before, "数えない");
});

// ---------------------------------------------------------------- ページごとの取得（表示したページの人だけ数える）

const page = (g, query, opts) => g.call("adbSearchStaff", { query, ...opts });

test("ページ: offset/limit の分だけ返し、返した人だけ数える。ページを合わせると先頭 50 人（番号順）と同じ", () => {
  const rows = Array.from({ length: 250 }, (_, i) => person(i));
  const g = setup(rows);
  const p1 = page(g, "総務課", { offset: 0, limit: 10 });
  assert.equal(p1.ok, true, JSON.stringify(p1));
  assert.deepEqual([p1.total, p1.available, p1.offset, p1.rows.length], [250, 50, 0, 10]);
  assert.equal(typeof p1.generation, "string");
  assert.equal(p1.generation, metaOf(g).gen);
  assert.deepEqual(left(g), { people: 490, searches: 299 }, "表示した 10 人だけ数える");
  const p2 = page(g, "総務課", { offset: 10, limit: 10 });
  assert.deepEqual(left(g), { people: 480, searches: 299 }, "同じ検索語のページ送りは回数に数えない");
  const again = page(g, "総務課", { offset: 0, limit: 10 });
  assert.deepEqual(again.rows, p1.rows);
  assert.deepEqual(left(g), { people: 480, searches: 299 }, "見た人をもう一度見ても数えない");
  const rest = page(g, "総務課", { offset: 20, limit: 50 });
  assert.equal(rest.rows.length, 30, "先頭 50 人より後は返さない");
  const all = page(g, "総務課", {});
  assert.deepEqual(all.rows.map((r) => r.email), [...p1.rows, ...p2.rows, ...rest.rows].map((r) => r.email), "offset/limit 省略は従来どおり先頭 50 人");
  assert.deepEqual(left(g), { people: 450, searches: 299 });
  page(g, "s1", { offset: 0, limit: 10 });
  page(g, "総務課", { offset: 0, limit: 10 });
  assert.equal(left(g).searches, 297, "別の検索語は数える（戻ってきた検索語も、直前と違えば数える）");
});

test("ページ: 範囲外の offset は rows [] だが、新しい検索語なら回数に数える（件数だけを数えずに取らせない）", () => {
  const g = setup(Array.from({ length: 30 }, (_, i) => person(i)));
  const r = page(g, "総務課", { offset: 40, limit: 10 });
  assert.deepEqual([r.ok, r.total, r.available, r.rows.length], [true, 30, 30, 0]);
  assert.deepEqual(left(g), { people: 500, searches: 299 });
  page(g, "総務課", { offset: 45, limit: 10 });
  assert.equal(left(g).searches, 299);
  const none = page(g, "存在しない", { offset: 0, limit: 10 });
  assert.equal(none.total, 0);
  assert.equal(left(g).searches, 299, "該当なしは数えない");
});

test("ページ: sort は先頭 50 人の中を並べ替えて切り出す（同点は番号順）。並べ替えは回数に数えない", () => {
  const rows = Array.from({ length: 120 }, (_, i) => person(i, { department: `課${i % 3}` }));
  const g = setup(rows);
  const base = page(g, "総務 or 課", {}).rows; // 先頭 50 人（番号順）
  const byDept = [...base].map((r, i) => ({ r, i }))
    .sort((a, b) => a.r.department.localeCompare(b.r.department, "ja") || a.i - b.i).map((x) => x.r.email);
  const asc = page(g, "総務 or 課", { offset: 0, limit: 20, sort: { key: "department", dir: "asc" } });
  assert.deepEqual(asc.rows.map((r) => r.email), byDept.slice(0, 20));
  const descRows = page(g, "総務 or 課", { offset: 0, limit: 50, sort: { key: "department", dir: "desc" } }).rows;
  const byDeptDesc = [...base].map((r, i) => ({ r, i }))
    .sort((a, b) => b.r.department.localeCompare(a.r.department, "ja") || a.i - b.i).map((x) => x.r.email);
  assert.deepEqual(descRows.map((r) => r.email), byDeptDesc, "降順でも同点は番号順");
  assert.deepEqual(new Set(descRows.map((r) => r.email)), new Set(base.map((r) => r.email)), "見られるのは先頭 50 人のまま");
  assert.equal(left(g).searches, 299);
});

test("ページ: 不正な offset・limit・sort は BAD_REQUEST（rows・total は返さず、状態も書かない）", () => {
  const g = setup(Array.from({ length: 30 }, (_, i) => person(i)));
  const bad = [
    { offset: -1, limit: 10 }, { offset: 1.5, limit: 10 }, { offset: "0", limit: 10 }, { offset: 0, limit: 0 },
    { offset: 0, limit: 51 }, { offset: 0, limit: "10" }, { offset: 0, limit: 10, sort: { key: "family", dir: "asc" } },
    { offset: 0, limit: 10, sort: { key: "name", dir: "up" } }, { offset: 0, limit: 10, sort: "name" },
  ];
  for (const opts of bad) {
    const r = page(g, "総務課", opts);
    assert.deepEqual([r.ok, r.code, r.rows, r.total], [false, "BAD_REQUEST", undefined, undefined], JSON.stringify(opts));
  }
  assert.equal(g.env.userProps.has(QUOTA), false);
  assert.equal(page(g, "総務課", { offset: 0, limit: 10, sort: null }).ok, true, "sort: null は並べ替えなし");
});

test("回数の上限に達しても、直前の検索語のページ送り・並べ替えはできる。人数の上限を超えるなら止める", () => {
  const rows = Array.from({ length: 200 }, (_, i) => person(i, { department: `課${Math.floor(i / 50)}` }));
  const g = setup(rows, { props: { ADB_SHARED_SHEET_URL: URL, ADB_SEARCH_WINDOW_MAX_CALLS: "2", ADB_SEARCH_WINDOW_MAX_PEOPLE: "40" } });
  assert.equal(page(g, "所属:^課0$", { offset: 0, limit: 10 }).ok, true);
  assert.equal(page(g, "所属:^課1$", { offset: 0, limit: 10 }).ok, true, "2 回目（上限ちょうど）は返る");
  assert.equal(page(g, "所属:^課2$", { offset: 0, limit: 10 }).code, "SEARCH_LIMIT", "新しい検索語は止める");
  assert.equal(page(g, "所属:^課0$", { offset: 10, limit: 10 }).code, "SEARCH_LIMIT", "直前でない検索語のページ送りも止める");
  const p2 = page(g, "所属:^課1$", { offset: 10, limit: 10 });
  assert.equal(p2.ok, true, JSON.stringify(p2));
  assert.equal(page(g, "所属:^課1$", { offset: 0, limit: 10, sort: { key: "name", dir: "desc" } }).ok, true, "並べ替えもできる");
  assert.equal(quota(g).calls, 2, "ページ送り・並べ替えは数えない");
  const rem = g.call("adbGetSearchRemaining");
  assert.equal(rem.searches, 0);
  assert.equal(rem.people, 40 - seenCount(g), "人数の残りはページ送りに使える分");
  // 人数の上限を超えるページは返さない
  const over = page(g, "所属:^課1$", { offset: 0, limit: 50 });
  assert.equal(over.code, "SEARCH_LIMIT_EXCEEDED");
  // 人数の上限ちょうどに達したら、ページ送りも止める
  const room = 40 - seenCount(g);
  assert.equal(page(g, "所属:^課1$", { offset: 50 - room, limit: room }).ok, true, "ちょうどまでは返す");
  assert.equal(page(g, "所属:^課1$", { offset: 0, limit: 10 }).code, "SEARCH_LIMIT", "人数の上限に達したら同じ検索語でも止める");
  assert.equal(g.call("adbGetSearchRemaining").people, 0);
});

test("回数で止めた記録（lockedReason の無い以前の記録も）は、直前の検索語のページ送りを止めない。人数で止めた記録は止める", () => {
  const rows = Array.from({ length: 100 }, (_, i) => person(i));
  const g = setup(rows);
  assert.equal(page(g, "総務課", { offset: 0, limit: 10 }).ok, true);
  const q = quota(g);
  const end = Date.now() + 3600 * 1000;
  g.env.userProps.set(QUOTA, JSON.stringify({ windowEnd: end, calls: 300, lockedUntil: end, carried: 0, lastQuery: q.lastQuery }));
  assert.equal(page(g, "総務課", { offset: 10, limit: 10 }).ok, true, "以前の記録: 人数は上限未満なので回数で止めたもの");
  assert.equal(page(g, "総務", { offset: 0, limit: 10 }).code, "SEARCH_LIMIT");
  g.env.userProps.set(QUOTA, JSON.stringify({ ...quota(g), lockedUntil: end, lockedReason: "people" }));
  assert.equal(page(g, "総務課", { offset: 20, limit: 10 }).code, "SEARCH_LIMIT", "人数で止めた記録");
});
