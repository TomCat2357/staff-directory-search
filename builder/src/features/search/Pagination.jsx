// 検索結果のページネーション。全件がpageSize以下なら非表示にする。

export default function Pagination({ page, pageSize, total, onPageChange }) {
  if (total <= pageSize) return null;

  const start = page * pageSize + 1;
  const end = Math.min(total, (page + 1) * pageSize);
  const hasPrev = page > 0;
  const hasNext = end < total;

  return (
    <div className="adb-pagination">
      <span>
        {total} 件中 {start}–{end} 件
      </span>
      <div className="adb-row">
        <button type="button" className="adb-btn adb-btn-sm" onClick={() => onPageChange(page - 1)} disabled={!hasPrev}>
          前へ
        </button>
        <button type="button" className="adb-btn adb-btn-sm" onClick={() => onPageChange(page + 1)} disabled={!hasNext}>
          次へ
        </button>
      </div>
    </div>
  );
}
