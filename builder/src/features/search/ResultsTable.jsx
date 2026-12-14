// 検索結果テーブル。5列＋選択チェックボックス＋行内メールコピー。ページングされた
// rows（現在ページ分のみ）を描画する。空状態の表示は呼び出し元（SearchPage）が担う。
// 画面が狭いときは表だけを横スクロールする（.adb-table-scroll）。

import { STAFF_COLUMNS } from "../../core/staffColumns.js";
import { useCopyToClipboard } from "../../app/hooks/useCopyToClipboard.js";

export default function ResultsTable({
  rows,
  sort,
  onSortToggle,
  selected,
  onToggleSelect,
  onToggleSelectAllVisible,
  allVisibleSelected,
}) {
  const { copiedKey, copy } = useCopyToClipboard();

  return (
    <div className="adb-table-scroll" tabIndex={0} role="region" aria-label="検索結果の表">
    <table className="adb-table">
      <thead>
        <tr>
          <th>
            <input
              type="checkbox"
              className="adb-checkbox"
              checked={allVisibleSelected}
              onChange={onToggleSelectAllVisible}
              aria-label="表示中の行を全選択"
            />
          </th>
          {STAFF_COLUMNS.map((col) => (
            <th key={col.key} onClick={() => onSortToggle(col.key)} style={{ cursor: "pointer" }}>
              {col.label}
              {sort.key === col.key ? (sort.dir === "asc" ? " ↑" : " ↓") : ""}
            </th>
          ))}
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.email}>
            <td>
              <input
                type="checkbox"
                className="adb-checkbox"
                checked={selected.has(row.email)}
                onChange={() => onToggleSelect(row.email)}
                aria-label={`${row.name} を選択`}
              />
            </td>
            {STAFF_COLUMNS.map((col) =>
              col.key === "email" ? (
                <td key={col.key} title={row.emails?.length > 1 ? row.emails.join(", ") : undefined}>
                  {row[col.key]}
                </td>
              ) : (
                <td key={col.key}>{row[col.key]}</td>
              ),
            )}
            <td>
              <button
                type="button"
                className="adb-btn adb-btn-sm"
                title="メールアドレスをコピー"
                onClick={() => copy(row.email, row.email)}
              >
                {copiedKey === row.email ? "コピー済み" : "アドレスをコピー"}
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  );
}
