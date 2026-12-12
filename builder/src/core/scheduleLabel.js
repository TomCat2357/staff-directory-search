// 設定画面に出す「名簿の更新頻度」の文言を組み立てる（React に依存しない）。
// 入力は adbGetSharedSheetInfo の応答 { sheetConfigured, sheetUpdatedAt, schedule }（schedule = { frequency, hour } または null。
// 管理者が指定スプレッドシート側で設定し、名簿シートの 1 行目に書かれた値）。

import { DEFAULT_ADMIN_SCHEDULE_HOUR } from "./constants.js";

const FREQUENCY_LABELS = { yearly: "毎年4/1", twice: "毎年4/1と10/1", monthly: "毎月1日" };

/** 応答から { frequency, hour } を取り出す。形式が合わなければ null。時刻が無い・不正なら既定（3 時）。 */
export function scheduleOf(info) {
  if (!info || typeof info !== "object") return null;
  const s = info.schedule;
  if (!s || typeof s !== "object") return null;
  const frequency = s.frequency;
  const rawHour = s.hour;
  if (frequency !== "none" && !Object.hasOwn(FREQUENCY_LABELS, frequency)) return null;
  const hour = Number.isInteger(rawHour) && rawHour >= 0 && rawHour <= 23 ? rawHour : DEFAULT_ADMIN_SCHEDULE_HOUR;
  return { frequency, hour };
}

/** 頻度と時刻から文言を作る。例:「毎年4/1 の 3時台」。「なし」は null。 */
export function formatSchedule(frequency, hour) {
  const label = FREQUENCY_LABELS[frequency];
  return label ? `${label} の ${hour}時台` : null;
}

/** 日本時間の年月日と時刻（例: 2026年4月1日 3:05）。不正なら null。 */
export function formatJstDateTime(iso) {
  const ms = Date.parse(iso || "");
  if (Number.isNaN(ms)) return null;
  const d = new Date(ms + 9 * 60 * 60 * 1000);
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${d.getUTCHours()}:${mm}`;
}

/** 名簿の更新日時（指定スプレッドシートの更新日時。日本時間）。分からなければ「不明」。 */
export function formatSourceUpdatedLabel(sourceUpdatedAt) {
  return formatJstDateTime(sourceUpdatedAt) || "不明";
}

/**
 * @param {"checking"|"done"} phase 問い合わせの状態
 * @param {object|null} info 応答（RPC 失敗なら null）
 * @returns {{scheduleText:string, updatedText:string|null}} updatedText が null のときは最終更新日時を出さない
 */
export function describeUpdateSchedule(phase, info) {
  if (phase !== "done") return { scheduleText: "確認中", updatedText: null };
  if (!info || typeof info !== "object") return { scheduleText: "取得できませんでした", updatedText: null };
  if (!info.sheetConfigured) return { scheduleText: "指定スプレッドシートが未設定です", updatedText: null };
  const updatedText = `指定スプレッドシートの最終更新日時：${formatJstDateTime(info.sheetUpdatedAt) || "未更新"}`;
  const sched = scheduleOf(info);
  // 頻度が分からない（スプレッドシートを読めない・まだ書き出されていない・以前の形式のシート）ときも、更新日時は出す。
  if (!sched) return { scheduleText: "名簿の自動更新：取得できませんでした", updatedText };
  const scheduleText = sched.frequency === "none"
    ? "自動更新なし（管理者が手動で更新します）"
    : `名簿の自動更新：${formatSchedule(sched.frequency, sched.hour)}`;
  return { scheduleText, updatedText };
}
