// gas/Code.gs の doGet: 利用者 ID・お気に入り・起動情報をページと一緒に渡す（暗号鍵は渡さない）（プロパティの読み出しは各 1 回）。
import test from "node:test";
import assert from "node:assert/strict";
import { loadGas, makeFakeSpreadsheet } from "./gasHarness.js";

const EMAIL = "user@city.example.jp";
const FAV_PROP = "addressDB.favoriteSearches.v1";
const UID_PROP = "addressDB.userId.v1";
const UID = "ab".repeat(32);
const favEnvelope = (items = []) => ({ initialized: true, schemaVersion: 1, revision: 3, state: { items, tombstones: {} } });
const item = (name, query) => ({ id: "f1", name, query, savedAt: 1, updatedAt: 1 });

// 指定スプレッドシート（名簿シートの 1 行目に更新日時がある）。
const sheet = () => {
  const ss = makeFakeSpreadsheet();
  ss.addSheet("職員情報", [["取得日時", "2026-04-01 09:00:00", "更新日時", "2026-04-01T00:00:00.000Z", "自動更新", "none", ""], ["氏名"], ["田中"]]);
  return ss;
};
const load = ({ fav, uid = UID, faviconReject, props = { ADB_SHARED_SHEET_URL: "https://docs.example.test/x" }, active = EMAIL } = {}) => {
  const userProps = {};
  if (uid) userProps[UID_PROP] = uid;
  if (fav !== undefined) userProps[FAV_PROP] = typeof fav === "string" ? fav : JSON.stringify(fav);
  return loadGas({ props, userProps, active, faviconReject, ss: sheet() });
};
const injected = (g, name) => {
  const h = g.env.html.find((x) => x.startsWith(`<script>window.${name}=`) || x.includes(`window.${name}=`));
  assert.ok(h, `${name} が差し込まれている`);
  const m = h.match(new RegExp(`window\\.${name}=(.*?);</script>`, "s"));
  return JSON.parse(m[1]);
};
const scriptCloseCount = (g) => g.env.html.join("").split("</script>").length - 1;

test("ふつうの起動: ユーザープロパティの読み出し 1 回・スクリプトプロパティの読み出し 1 回", () => {
  const g = load({ fav: favEnvelope([item("総務", "総務課")]) });
  g.context.doGet({});
  assert.deepEqual(g.env.reads, { user: 1, script: 1 });
  assert.deepEqual(injected(g, "__ADB_BOOT__"), { sheetConfigured: true, sheetUpdatedAt: "2026-04-01T00:00:00.000Z" });
  assert.equal(injected(g, "__ADB_USER_ID__"), UID);
  assert.ok(!g.env.html.join("").includes("__ADB_KEK__"), "暗号鍵は渡さない");
  assert.equal(g.env.fetches.length, 0);
  assert.ok(!g.env.html.join("").includes("docs.example.test"), "URL はページへ渡さない");
});

test("起動情報の更新日時: 名簿シートの 1 行目から読み、覚えている間（2 回目以降）はスプレッドシートを開かない。読めなくても doGet は成功する", () => {
  const g = load();
  g.context.doGet({});
  assert.equal(g.env.opened.length, 1);
  g.env.html.length = 0;
  g.env.reads = { user: 0, script: 0 };
  g.context.doGet({});
  assert.equal(g.env.opened.length, 1, "2 回目は開かない");
  assert.deepEqual(g.env.reads, { user: 1, script: 1 });
  assert.deepEqual(injected(g, "__ADB_BOOT__"), { sheetConfigured: true, sheetUpdatedAt: "2026-04-01T00:00:00.000Z" });
  const g2 = load();
  g2.env.openFails = true;
  assert.doesNotThrow(() => g2.context.doGet({}));
  assert.deepEqual(injected(g2, "__ADB_BOOT__"), { sheetConfigured: true, sheetUpdatedAt: "" });
});

test("お気に入りがまだ無い（初回）でも読み出しは各 1 回で、既定の状態が入る", () => {
  const g = load();
  g.context.doGet({});
  assert.deepEqual(g.env.reads, { user: 1, script: 1 });
  assert.deepEqual(injected(g, "__ADB_FAVORITES__"), g.call("adbGetFavoriteSearches"));
  assert.equal(injected(g, "__ADB_FAVORITES__").initialized, false);
});

test("注入されるお気に入りは adbGetFavoriteSearches の戻りと一致する", () => {
  const g = load({ fav: favEnvelope([item("総務", "総務課"), { ...item("人事", "人事課"), id: "f2" }]) });
  g.context.doGet({});
  const rpc = g.call("adbGetFavoriteSearches");
  assert.equal(rpc.ok, true);
  assert.deepEqual(injected(g, "__ADB_FAVORITES__"), rpc);
  assert.equal(injected(g, "__ADB_FAVORITES__").revision, 3);
});

test("お気に入りに </script> や U+2028 を含めても、出力 HTML に生の </script> が増えない", () => {
  const evil = "</script><script>alert(1)</script>&<>\u2028\u2029";
  const g = load({ fav: favEnvelope([item(evil, evil)]) });
  g.context.doGet({});
  const all = g.env.html.join("");
  assert.equal(scriptCloseCount(g), 6, "差し込み 6 個の </script> だけ");
  assert.ok(!all.includes("<script>alert"));
  assert.ok(!/[\u2028\u2029]/.test(all));
  assert.equal(injected(g, "__ADB_FAVORITES__").state.items[0].name, evil, "復号すると元の値");
});

test("お気に入りが壊れていたら null を入れ、doGet は成功し、他の値は渡る（壊れた値は上書きしない）", () => {
  const g = load({ fav: "{not json" });
  assert.doesNotThrow(() => g.context.doGet({}));
  assert.equal(injected(g, "__ADB_FAVORITES__"), null);
  assert.equal(g.env.userProps.get(FAV_PROP), "{not json");
  const g2 = load({ fav: { initialized: true, schemaVersion: 99, revision: 1, state: { items: [], tombstones: {} } } });
  g2.context.doGet({});
  assert.equal(injected(g2, "__ADB_FAVORITES__"), null);
});

test("利用者 ID: メールアドレスを使わず、UserProperties の乱数。初回だけ作って保存し、以後は同じ値。メールが取れなくても動く", () => {
  const g = load({ fav: favEnvelope(), uid: null, active: "" });
  assert.doesNotThrow(() => g.context.doGet({}));
  const id = injected(g, "__ADB_USER_ID__");
  assert.match(id, /^[0-9a-f]{64}$/);
  assert.equal(g.env.userProps.get(UID_PROP), id);
  assert.equal(injected(g, "__ADB_FAVORITES__").userId, id, "メールが取れなくてもお気に入りは使える");
  g.env.html.length = 0;
  g.context.doGet({});
  assert.equal(injected(g, "__ADB_USER_ID__"), id, "2 回目以降は同じ値");
  assert.equal(g.call("adbGetFavoriteSearches").userId, id);
  // メールアドレスから計算した値ではない（同じメールアドレスでも、乱数が違えば別の値になる）
  const other = load({ fav: favEnvelope(), uid: null, active: "" });
  other.env.nextId = 100; // 偽物の getUuid は連番なので、別の乱数になるようにずらす
  other.context.doGet({});
  assert.match(injected(other, "__ADB_USER_ID__"), /^[0-9a-f]{64}$/);
  assert.notEqual(injected(other, "__ADB_USER_ID__"), id);
  // 壊れた値は目印にすぎないので作り直す
  const broken = load({ uid: "not-hex" });
  broken.context.doGet({});
  assert.match(injected(broken, "__ADB_USER_ID__"), /^[0-9a-f]{64}$/);
  assert.equal(broken.env.userProps.get(UID_PROP), injected(broken, "__ADB_USER_ID__"));
});

test("最後の検索語は保存しない: doGet は渡さず、以前の版が残した UserProperties の値は消す", () => {
  const LQ = "addressDB.lastQuery.v1";
  const g = loadGas({ props: { ADB_SHARED_SHEET_URL: "https://docs.example.test/x" }, userProps: { [UID_PROP]: UID, [LQ]: "総務" }, active: EMAIL, ss: sheet() });
  g.context.doGet({});
  assert.ok(!g.env.html.join("").includes("__ADB_LAST_QUERY__"));
  assert.equal(g.env.userProps.has(LQ), false, "残っていた値を消す");
  assert.equal(typeof g.context.adbSaveLastQuery, "undefined");
  const fresh = load();
  fresh.context.doGet({});
  assert.deepEqual(fresh.env.reads, { user: 1, script: 1 });
});

test("お気に入りの保存: 利用者 ID が一致しなければ AUTH（保存時には ID を作らない）", () => {
  const g = load({ fav: favEnvelope([item("a", "b")]) });
  const payload = (expectedUserId) => ({ initialized: true, expectedInitialized: true, expectedUserId, sourceSyncedRevision: 3, schemaVersion: 1, state: { items: [], tombstones: {} }, revision: 3 });
  assert.equal(g.call("adbSaveFavoriteSearches", payload("cd".repeat(32))).code, "AUTH");
  assert.equal(g.call("adbSaveFavoriteSearches", payload(UID)).ok, true);
  const fresh = load({ fav: favEnvelope([item("a", "b")]), uid: null });
  assert.equal(fresh.call("adbSaveFavoriteSearches", payload(UID)).code, "AUTH");
  assert.equal(fresh.env.userProps.has(UID_PROP), false);
});

test("__USER_EMAIL__ を出さず、生のメールアドレスもページに入れない", () => {
  const g = load({ fav: favEnvelope() });
  g.context.doGet({});
  const all = g.env.html.join("");
  assert.ok(!all.includes("__USER_EMAIL__"));
  assert.ok(!all.includes(EMAIL));
});

test("スクリプトプロパティが未設定なら sheetConfigured:false", () => {
  const g = load({ props: {} });
  g.context.doGet({});
  assert.deepEqual(injected(g, "__ADB_BOOT__"), { sheetConfigured: false, sheetUpdatedAt: "" });
  assert.equal(g.env.opened.length, 0);
});

test("adbJsonForScript_: < > & U+2028/2029 を \\uXXXX にし、undefined は null", () => {
  const g = loadGas({});
  const out = g.context.adbJsonForScript_({ a: "</script>&\u2028\u2029" });
  assert.equal(out, '{"a":"\\u003c/script\\u003e\\u0026\\u2028\\u2029"}');
  assert.equal(g.context.adbJsonForScript_(undefined), "null");
});

test("RPC 経路は従来どおり: adbGetFavoriteSearches は getProperty、保存は衝突で CONFLICT を返す", () => {
  const g = load({ fav: favEnvelope([item("a", "b")]) });
  const rpc = g.call("adbGetFavoriteSearches");
  const stale = g.call("adbSaveFavoriteSearches", { initialized: true, expectedInitialized: true, expectedUserId: rpc.userId, sourceSyncedRevision: 1, schemaVersion: 1, state: { items: [], tombstones: {} }, revision: 1 });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, "CONFLICT");
  assert.equal(stale.revision, 3);
});

test("doGet はスクリプトプロパティ ADB_ICON_URL をタブのアイコン（favicon）にし、ページにも渡す。未設定なら設定せず、失敗しても画面は出す", () => {
  const ICON = "https://example.test/icon.png";
  const g = load({ props: { ADB_ICON_URL: ` ${ICON} ` } });
  g.context.doGet({});
  assert.equal(g.env.faviconUrl, ICON);
  assert.equal(injected(g, "__ADB_ICON_URL__"), ICON);
  assert.deepEqual(g.env.reads, { user: 1, script: 1 }, "追加の読み出しはしない");
  const g0 = load();
  g0.context.doGet({});
  assert.equal(g0.env.faviconUrl, undefined);
  assert.equal(injected(g0, "__ADB_ICON_URL__"), "");
  const old = load({ props: { ICON_URL: ICON } });
  old.context.doGet({});
  assert.equal(old.env.faviconUrl, undefined, "接頭辞なしの旧名は読まない");
  const g2 = load({ props: { ADB_ICON_URL: ICON } });
  const create = g2.context.HtmlService.createHtmlOutputFromFile;
  g2.context.HtmlService.createHtmlOutputFromFile = (name) => Object.assign(create(name), { setFaviconUrl() { throw new Error("bad icon"); } });
  g2.context.doGet({});
  assert.ok(g2.env.html.length > 0);
});

const DRIVE_ID = "17zczYL3tcVS538fGYKus86jkSLRFEz7J";

test("アイコンの整形: ドライブのファイル ID・共有 URL は lh3 の URL に、その他の https は拡張子の目印つきに（冪等）", () => {
  const g = load();
  const parse = (v) => g.call("AdbParseIconUrl_", v);
  const lh3 = `https://lh3.googleusercontent.com/d/${DRIVE_ID}#.png`;
  for (const v of [DRIVE_ID, ` ${DRIVE_ID} `, `https://drive.google.com/uc?export=view&id=${DRIVE_ID}&.png`, `https://drive.google.com/file/d/${DRIVE_ID}/view?usp=sharing`, `https://drive.google.com/open?id=${DRIVE_ID}`, lh3]) {
    assert.equal(parse(v), lh3, v);
  }
  assert.equal(parse(`${DRIVE_ID}#.ico`), `https://lh3.googleusercontent.com/d/${DRIVE_ID}#.ico`);
  assert.equal(parse("https://example.test/icon.png"), "https://example.test/icon.png");
  assert.equal(parse("https://example.test/icon?x=1"), "https://example.test/icon?x=1#.png");
  assert.equal(parse("https://example.test/icon?x=1#.png"), "https://example.test/icon?x=1#.png");
  for (const bad of ["", null, undefined, "http://example.test/a.png", "javascript:alert(1)", "https://example.test/a b.png", 'https://example.test/"x".png', "https://example.test/a<b>.png", "https://example.test/a#frag", "https://drive.google.com/drive/folders/x", "short"]) {
    assert.equal(parse(bad), "", String(bad));
  }
});

test("タブのアイコン: ドライブの画像は拡張子をクエリ末尾に置いた候補を順に試し、通ったものを使う。画面へは lh3 の URL を渡す", () => {
  const uc = `https://drive.google.com/uc?export=view&id=${DRIVE_ID}&.png`;
  const g = load({ props: { ADB_ICON_URL: `https://drive.google.com/file/d/${DRIVE_ID}/view` } });
  g.context.doGet({});
  assert.equal(g.env.faviconUrl, uc);
  assert.equal(injected(g, "__ADB_ICON_URL__"), `https://lh3.googleusercontent.com/d/${DRIVE_ID}#.png`);
  // 1 つ目が拒否されたら次の候補
  const g2 = load({ props: { ADB_ICON_URL: DRIVE_ID }, faviconReject: (url) => url === uc });
  g2.context.doGet({});
  assert.deepEqual(g2.env.faviconTried, [uc, `https://lh3.googleusercontent.com/d/${DRIVE_ID}?.png`]);
  assert.equal(g2.env.faviconUrl, `https://lh3.googleusercontent.com/d/${DRIVE_ID}?.png`);
  // 拡張子の無い URL は、目印をクエリ末尾へ
  const g3 = load({ props: { ADB_ICON_URL: "https://example.test/icon?x=1" } });
  g3.context.doGet({});
  assert.equal(g3.env.faviconUrl, "https://example.test/icon?x=1&.png");
  // 使えない値は設定せず、画面にも渡さない
  const g4 = load({ props: { ADB_ICON_URL: "http://example.test/a.png" } });
  g4.context.doGet({});
  assert.equal(g4.env.faviconUrl, undefined);
  assert.equal(injected(g4, "__ADB_ICON_URL__"), "");
});

test("スクリプトプロパティのキーが無ければ doGet が既定値で作る（上限はコードの既定値、シートの参照・アイコンは none、リセットキーは {}）。ある値は書き換えない", () => {
  const ALL = {
    ADB_SHARED_SHEET_URL: "none", ADB_SHARED_SHEET_NAME: "none", ADB_ICON_URL: "none", ADB_ROSTER_EMAIL_FILTER: "^[st]",
    ADB_SEARCH_MAX_ROWS: "50", ADB_SEARCH_WINDOW_MAX_PEOPLE: "500", ADB_SEARCH_WINDOW_MAX_CALLS: "300",
    ADB_SEARCH_DAY_MAX_PEOPLE: "500", ADB_SEARCH_WEEK_MAX_PEOPLE: "2000", ADB_SEARCH_MONTH_MAX_PEOPLE: "2000",
    ADB_PAGE_SIZE_OPTIONS: "10,15,20,50", ADB_DEFAULT_PAGE_SIZE: "50", ADB_SEARCH_DELAY_MAX_MS: "5000", ADB_SEARCH_DELAY_DEFAULT_MS: "800",
    ADB_SEARCH_RESET_KEYS: "{}", ADB_SEARCH_RESET_USED: "{}",
  };
  // 何も無い
  const g = load({ props: {} });
  g.context.doGet({});
  assert.deepEqual(Object.fromEntries(g.env.props), ALL);
  assert.equal(injected(g, "__ADB_BOOT__").sheetConfigured, false, "URL が none なら未設定");
  assert.equal(injected(g, "__ADB_ICON_URL__"), "");
  // 2 回目は書かない（キーがそろっている）
  const writes = [];
  g.set(`PropertiesService.getScriptProperties = (function(real) { return function() { var p = real(); var set = p.setProperty; p.setProperty = function(k, v) { globalThis.__writes.push(k); return set(k, v); }; return p; }; })(PropertiesService.getScriptProperties)`);
  g.context.__writes = writes;
  g.context.doGet({});
  assert.deepEqual(writes, []);
  // 一部だけある: 無いキーだけを足し、ある値（空・不正な値も）は書き換えない
  const g2 = load({ props: { ADB_SHARED_SHEET_URL: "https://docs.example.test/x", ADB_SEARCH_MAX_ROWS: "", ADB_SEARCH_DAY_MAX_PEOPLE: "inf", ADB_SEARCH_RESET_KEYS: '{"some-key-123":"2099-01-01"}' } });
  g2.context.doGet({});
  assert.deepEqual(Object.fromEntries(g2.env.props), { ...ALL, ADB_SHARED_SHEET_URL: "https://docs.example.test/x", ADB_SEARCH_MAX_ROWS: "", ADB_SEARCH_DAY_MAX_PEOPLE: "inf", ADB_SEARCH_RESET_KEYS: '{"some-key-123":"2099-01-01"}' });
  assert.equal(injected(g2, "__ADB_BOOT__").sheetConfigured, true);
});

test("シートの参照・アイコンの none（大文字・小文字・前後の空白を問わない）は未設定と同じ。書けなくても doGet は画面を出す", () => {
  const g = load({ props: { ADB_SHARED_SHEET_URL: " NONE ", ADB_SHARED_SHEET_NAME: "None", ADB_ICON_URL: "none" } });
  assert.deepEqual(g.call("AdbSheetConfigFromProps_", { ADB_SHARED_SHEET_URL: " NONE ", ADB_SHARED_SHEET_NAME: "None" }), { url: "", tab: "", emailFilter: "^[st]" });
  g.set(`PropertiesService.getScriptProperties = (function(real) { return function() { var p = real(); p.setProperty = function() { throw new Error("quota"); }; return p; }; })(PropertiesService.getScriptProperties)`);
  g.context.doGet({});
  assert.equal(injected(g, "__ADB_BOOT__").sheetConfigured, false);
  assert.equal(injected(g, "__ADB_ICON_URL__"), "");
  assert.equal(g.call("adbSearchStaff", { query: "田中" }).code, "SHEET_NOT_CONFIGURED");
});
