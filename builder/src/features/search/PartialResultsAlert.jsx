// 該当件数が 1 回の検索で表示できる人数を超えたときの注意。
// 一部の人しか表示されない（ページを送っても出てこない）ことを、目立つ形で知らせ、条件の追加を促す。
// 「名簿に載っていない」と誤解されないようにするため。

export default function PartialResultsAlert({ total, shownCount }) {
  if (!(total > shownCount)) return null;
  return (
    <div className="adb-alert-warning" role="status">
      <span className="adb-alert-warning-icon" aria-hidden="true">⚠</span>
      <span>
        該当する {total} 件のうち <strong>{shownCount} 件だけ</strong>を表示しています。表示されていない人もいます（ページを送っても出てきません）。
        <strong>条件を追加して絞り込んでください</strong>（例: 「佐藤」→「佐藤 総務課」）。
      </span>
    </div>
  );
}
