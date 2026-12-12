/**
 * Google Apps Script との橋渡し（google.script.run のラッパー）。
 *
 * 参照元 nested_form_builder/builder/src/services/gasClient.js のブリッジ核だけを移植した
 * もので、adminOnly authKey 注入や URL pid 解決（formPidContext / arrays.js 依存）は
 * このアプリに存在しないため持たない。
 */

import { toSheetInfo } from "../core/sheetUrl.js";

export const hasScriptRun = () => typeof google !== "undefined" && google?.script?.run;

const normalizeScriptRunError = (err) => {
  if (err instanceof Error) return err;
  if (typeof err === "string") return new Error(err);
  if (err && typeof err.message === "string") return new Error(err.message);
  try { return new Error(JSON.stringify(err) || "Apps Script call failed"); }
  catch (jsonErr) { return new Error("Apps Script call failed"); }
};

const createGasApiError = (message, { code, result } = {}) => {
  const error = new Error(message);
  if (code) error.code = code;
  if (result !== undefined) error.result = result;
  return error;
};

export const callScriptRun = (functionName, payload) =>
  new Promise((resolve, reject) => {
    if (!hasScriptRun()) {
      reject(new Error("この機能はGoogle Apps Script環境でのみ利用可能です"));
      return;
    }
    const safeFunctionName = typeof functionName === "string" ? functionName.trim() : "";
    if (!safeFunctionName) {
      reject(new Error("Apps Script functionName is required"));
      return;
    }

    const runner = google.script.run
      .withSuccessHandler(resolve)
      .withFailureHandler((error) => reject(normalizeScriptRunError(error)));

    const remoteFunction = runner?.[safeFunctionName];
    if (typeof remoteFunction !== "function") {
      reject(new Error(`Apps Script function "${safeFunctionName}" is not available`));
      return;
    }

    try {
      remoteFunction.call(runner, payload);
    } catch (error) {
      reject(normalizeScriptRunError(error));
    }
  });

// DRY化のための共通APIラッパー
// quiet=true の呼び出し（起動時の先行プリフェッチ等、失敗が想定内で呼び出し側が握り潰すもの）は
// console.error を出さない。エラー自体は throw するので呼び出し側のハンドリングは変わらない。
export const fetchGasApi = async (functionName, payload, errorMessage, { quiet = false } = {}) => {
  try {
    const result = await callScriptRun(functionName, payload);
    if (!result || result.ok === false) {
      throw createGasApiError(result?.error || errorMessage, {
        code: result?.code,
        result,
      });
    }
    return result;
  } catch (error) {
    if (!quiet) console.error(`[gasClient] ${functionName} failed`, error);
    throw error;
  }
};

// ---------------------------------------------------------------- 指定スプレッドシート

/** doGet が差し込んだ起動情報 { sheetConfigured, sheetUpdatedAt }。無ければ null。 */
export const readBootInfo = () => {
  try {
    const boot = typeof window !== "undefined" ? window.__ADB_BOOT__ : null;
    return boot && typeof boot === "object" ? boot : null;
  } catch {
    return null;
  }
};

/**
 * 指定スプレッドシートの今の情報を取り直す（手動更新・設定画面）。応答は { ok, sheetConfigured, sheetUpdatedAt, schedule }
 * （schedule = { frequency, hour } または null。名簿シートの 1 行目に管理者のスクリプトが書いた値）。
 */
export const fetchSharedSheetStatus = () =>
  fetchGasApi("adbGetSharedSheetInfo", {}, "指定スプレッドシートの情報を取得できませんでした", { quiet: true });

/** 起動情報 { sheetConfigured, sheetUpdatedAt } を取り直す（手動更新時など）。 */
export const fetchSharedSheetInfo = async () => toSheetInfo(await fetchSharedSheetStatus());

/** doGet が差し込んだ最後の検索語（サーバーの UserProperties の値）。無ければ ""。 */
export const readLastQuery = () => {
  try {
    const q = typeof window !== "undefined" ? window.__ADB_LAST_QUERY__ : "";
    return typeof q === "string" ? q : "";
  } catch {
    return "";
  }
};

/** 最後の検索語をサーバー（利用者ごとの UserProperties）へ保存する。空文字なら消す。失敗は呼び出し側が握る。 */
export const saveLastQuery = (query) => fetchGasApi("adbSaveLastQuery", { query }, "検索語を保存できませんでした", { quiet: true });

/** doGet が差し込んだアイコンの画像 URL（スクリプトプロパティ ADB_ICON_URL）。無ければ ""。表示用の URL は core/iconUrl.js で決める。 */
export const readIconUrl = () => {
  try {
    const url = typeof window !== "undefined" ? window.__ADB_ICON_URL__ : "";
    return typeof url === "string" ? url : "";
  } catch {
    return "";
  }
};

/**
 * doGet が差し込んだ起動時のお知らせ { id, title, body }（指定スプレッドシートの「お知らせ」シート。gas/notice.gs）。
 * 無い・掲載期間外・「今後表示しない」にしたもの・形が不正なら null。
 */
export const readNotice = () => {
  try {
    const n = typeof window !== "undefined" ? window.__ADB_NOTICE__ : null;
    if (!n || typeof n !== "object") return null;
    const { id, title, body } = n;
    if (typeof id !== "string" || !/^[0-9a-f]{32}$/.test(id) || typeof body !== "string" || !body) return null;
    return { id, title: typeof title === "string" && title ? title : "お知らせ", body };
  } catch {
    return null;
  }
};

/** このお知らせを今後表示しない（サーバーの UserProperties に ID を保存する）。失敗は呼び出し側が握る。 */
export const dismissNotice = (id) => fetchGasApi("adbDismissNotice", { id }, "お知らせの設定を保存できませんでした", { quiet: true });

/**
 * 名簿をサーバーで検索する。応答は { ok, total, rows, remaining: { people, searches }, updatedAt }
 * （rows = サーバーが選んだ最大 100 件。上限・一時エラー等は code 付きの Error になる）。
 */
export const searchStaff = (query) => fetchGasApi("adbSearchStaff", { query }, "検索できませんでした");
