// 指定スプレッドシートの起動情報の扱い（React に依存しない）。

/** サーバーの応答（doGet の起動情報・adbGetSharedSheetInfo）から、タブ内で持つ起動情報 { sheetConfigured, sheetUpdatedAt } を作る。 */
export function toSheetInfo(source) {
  return { sheetConfigured: Boolean(source?.sheetConfigured), sheetUpdatedAt: source?.sheetUpdatedAt || "" };
}
