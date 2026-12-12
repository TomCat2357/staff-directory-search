// 検索結果ツールバー。件数表示・選択メールの一括コピーを担う。

import { useCopyToClipboard } from "../../app/hooks/useCopyToClipboard.js";

export default function ResultsToolbar({ total, shownCount, searching, selectedRows }) {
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
          該当件数 {total} 件{total > shownCount ? `（ランダムに選んだ ${shownCount} 件を表示）` : ""}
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
