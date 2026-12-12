// 以前の版が端末に残した暗号化済みの名簿・設定の掃除。名簿は端末に置かなくなったので、起動時に 1 回消す。
// 消せなくても（blocked・使えない環境）動作に影響しないので、失敗は黙って諦める。

import { DB_NAME } from "../core/constants.js";

const LEGACY_LOCAL_STORAGE_KEYS = ["AddressDB.memoryOnly", "AddressDB.noCacheMode"];

export function purgeLegacyDeviceData({ indexedDB = globalThis.indexedDB, localStorage = globalThis.localStorage } = {}) {
  try { indexedDB?.deleteDatabase(DB_NAME); } catch { /* 消せなくても動作に影響しない */ }
  for (const key of LEGACY_LOCAL_STORAGE_KEYS) {
    try { localStorage?.removeItem(key); } catch { /* 同上 */ }
  }
}
