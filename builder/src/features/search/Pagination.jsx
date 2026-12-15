// 検索結果のページネーション。ページを送って見られる件数（available。先頭 50 件まで）が pageSize 以下なら非表示にする。
// サーバーは表示するページの人だけを返すので、まだ受け取っていないページは「次へ」を押したときに取りに行く（loading の間は「読み込み中…」）。

export default function Pagination({ page, pageSize, total, available, loading, onPageChange }) {
  if (available <= pageSize) return null;

  const start = page * pageSize + 1;
  const end = Math.min(available, (page + 1) * pageSize);
  const hasPrev = page > 0;
  const hasNext = end < available;

  return (
    <div className="adb-pagination">
      <span>
        {total > available ? `先頭 ${available} 件` : `${available} 件`}中 {start}–{end} 件
        {loading && (
          <span className="adb-searching" role="status">
            <span className="adb-spinner" aria-hidden="true" />
            読み込み中…
          </span>
        )}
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
