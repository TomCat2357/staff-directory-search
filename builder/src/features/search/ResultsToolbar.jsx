// 検索結果ツールバー。件数表示・選択メールの一括コピーを担う。
// 選択は受け取ったページの人が対象。該当件数が表示できる件数より多いときの注意は、見落とさないよう SearchPage の警告（PartialResultsAlert）で出す。

import { useCopyToClipboard } from "../../app/hooks/useCopyToClipboard.js";

export default function ResultsToolbar({ total, available, searching, selectedRows }) {
  const { copiedKey, copy } = useCopyToClipboard();

  const hasSelection = selectedRows.length > 0;
  const copyKey = "selected-emails";

  const handleCopySelected = () => {
    if (!hasSelection) return;
    copy(selectedRows.map((r) => r.email).join("; "), copyKey);
  };

  return (
    <div className="adb-col" style={{ gap: 6, marginBottom: 12 }}>
      <div className="adb-toolbar">
        <span className="adb-muted">
          該当件数 {total} 件{total > available ? `（先頭 ${available} 件まで表示できます）` : ""}
          {hasSelection ? `（${selectedRows.length} 件選択中）` : ""}
          {searching && (
            <span className="adb-searching" role="status">
              <span className="adb-spinner" aria-hidden="true" />
              検索中…
            </span>
          )}
        </span>
        <div className="adb-row">
          <button
            type="button"
            className="adb-btn adb-btn-sm"
            title="選択した職員のメールアドレスをコピー"
            onClick={handleCopySelected}
            disabled={!hasSelection}
          >
            {copiedKey === copyKey ? "コピー済み" : "選択したアドレスをコピー"}
          </button>
        </div>
      </div>
    </div>
  );
}
