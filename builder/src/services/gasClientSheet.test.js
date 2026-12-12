// gasClient の指定スプレッドシート取得（google.script.run を偽物に差し替えて検証）。
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { searchStaff, fetchSharedSheetInfo, fetchSharedSheetStatus, readBootInfo } from "./gasClient.js";

function installRun(handlers) {
  const calls = [];
  globalThis.google = {
    script: {
      run: {
        withSuccessHandler(ok) {
          return {
            withFailureHandler(ng) {
              return new Proxy({}, {
                get: (_t, name) => (payload) => {
                  calls.push([name, payload]);
                  try { ok(handlers[name](payload, calls.filter((c) => c[0] === name).length)); } catch (e) { ng(e); }
                },
              });
            },
          };
        },
      },
    },
  };
  return calls;
}
afterEach(() => { delete globalThis.google; delete globalThis.window; });

test("検索: adbSearchStaff へ { query } を送り、応答をそのまま返す", async () => {
  const reply = { ok: true, total: 120, rows: [{ name: "田中 太郎", email: "s1@city.example.jp" }], remaining: { people: 998, searches: 299 }, updatedAt: "U1" };
  const calls = installRun({ adbSearchStaff: () => reply });
  assert.deepEqual(await searchStaff("田中"), reply);
  assert.deepEqual(calls, [["adbSearchStaff", { query: "田中" }]]);
});

test("検索: サーバーのエラー（上限・一時エラーなど）は code と日本語メッセージ付きの Error になる", async () => {
  installRun({ adbSearchStaff: () => ({ ok: false, code: "SEARCH_LIMIT", error: "検索の上限に達しました。12:30 以降に再開できます" }) });
  const err = await searchStaff("田中").catch((e) => e);
  assert.equal(err.code, "SEARCH_LIMIT");
  assert.match(err.message, /上限/);
  installRun({ adbSearchStaff: () => ({ ok: false }) });
  assert.equal((await searchStaff("x").catch((e) => e)).message, "検索できませんでした");
});

test("指定スプレッドシートの情報: 起動情報は { sheetConfigured, sheetUpdatedAt } に絞り、設定画面用は自動更新の頻度も含む応答をそのまま返す", async () => {
  const reply = { ok: true, sheetConfigured: true, sheetUpdatedAt: "U1", schedule: { frequency: "yearly", hour: 3 } };
  installRun({ adbGetSharedSheetInfo: () => reply });
  assert.deepEqual(await fetchSharedSheetInfo(), { sheetConfigured: true, sheetUpdatedAt: "U1" });
  assert.deepEqual(await fetchSharedSheetStatus(), reply);
  installRun({ adbGetSharedSheetInfo: () => ({ ok: false, error: "boom" }) });
  await assert.rejects(fetchSharedSheetStatus(), /boom/);
});

test("全件取得と管理者向けの呼び出しは無い（名簿は端末に取らず、書き出し・設定の保存は指定スプレッドシート側で行う）", async () => {
  const client = await import("./gasClient.js");
  for (const name of ["fetchSharedSheetRows", "quickSearchStaffOnServer", "searchStaffOnServer", "publishToSharedSheet", "getAdminStatus", "saveAdminSettings", "saveNotifyEmails", "sendTestNotifyMail", "saveSharedSheetUrl", "saveSharedSheetName"]) {
    assert.equal(client[name], undefined, name);
  }
});

test("起動情報: window.__ADB_BOOT__ があれば使い、無い・null なら null", () => {
  globalThis.window = {};
  assert.equal(readBootInfo(), null);
  globalThis.window = { __ADB_BOOT__: null };
  assert.equal(readBootInfo(), null);
  globalThis.window = { __ADB_BOOT__: { sheetConfigured: true, sheetUpdatedAt: "x" } };
  assert.deepEqual(readBootInfo(), { sheetConfigured: true, sheetUpdatedAt: "x" });
});
