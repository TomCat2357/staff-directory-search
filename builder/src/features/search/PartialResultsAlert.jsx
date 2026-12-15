// 該当件数が、ページを送って見られる件数（先頭 50 件まで）を超えたときの注意。
// それより後の人はページを送っても出てこないことを、目立つ形で知らせ、条件の追加を促す。
// 「名簿に載っていない」と誤解されないようにするため。

export default function PartialResultsAlert({ total, available }) {
  if (!(total > available)) return null;
  return (
    <div className="adb-alert-warning" role="status">
      <span className="adb-alert-warning-icon" aria-hidden="true">⚠</span>
      <span>
        該当する {total} 件のうち、表示できるのは<strong>先頭 {available} 件まで</strong>です。それより後の人は、ページを送っても出てきません。
        <strong>条件を追加して絞り込んでください</strong>（例: 「佐藤」→「佐藤 総務課」）。
      </span>
    </div>
  );
}
