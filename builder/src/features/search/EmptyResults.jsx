// 検索前（検索語が空）の表示。結果の表と同じ列見出しを薄く出し、その下の点線の枠に案内文を置く
// （「ここに一覧が出る」ことが見た目で分かるように）。

import { STAFF_COLUMNS } from "../../core/staffColumns.js";
import { SEARCH_MODE_BUTTON } from "../../core/searchMode.js";

export default function EmptyResults({ mode }) {
  const how = mode === SEARCH_MODE_BUTTON ? "を入力して「検索」を押すと" : "で検索すると";
  return (
    <div className="adb-empty-results">
      <div className="adb-table-scroll">
      <table className="adb-table" aria-hidden="true">
        <thead>
          <tr>
            <th style={{ width: 32 }} />
            {STAFF_COLUMNS.map((col) => (
              <th key={col.key}>{col.label}</th>
            ))}
          </tr>
        </thead>
      </table>
      </div>
      <div className="adb-empty-results-body" role="status">
        <span aria-hidden="true" className="adb-empty-results-icon">🔍</span>
        <span>名前・所属・メールアドレスなど{how}、ここに一覧が表示されます</span>
      </div>
    </div>
  );
}
