// 検索バー。IME変換中はコミットしない（useDebouncedSearchInput 側で対応済み）。
// 入力が止まってから（設定の遅延ミリ秒後に）サーバーで検索する（検索ボタンは無い）。空欄では検索しない。

import { useDebouncedSearchInput } from "../../app/hooks/useDebouncedSearchInput.js";

export default function SearchBar({ query, onCommit, delayMs }) {
  const { inputValue, handleChange, handleCompositionStart, handleCompositionEnd, commitNow } =
    useDebouncedSearchInput({ value: query, onCommit, delayMs });

  const handleClear = () => {
    handleChange("");
    commitNow();
  };

  return (
    <div className="adb-col" style={{ gap: 4, marginBottom: 12 }}>
      <div className="adb-row">
        <input
          type="text"
          className="adb-input"
          style={{ flex: 1 }}
          placeholder="例: 田中 / 所属:総務課 田中"
          value={inputValue}
          onChange={(e) => handleChange(e.target.value)}
          onCompositionStart={handleCompositionStart}
          onCompositionEnd={(e) => handleCompositionEnd(e.target.value)}
        />
        {inputValue && (
          <button type="button" className="adb-btn adb-btn-sm" onClick={handleClear} aria-label="検索条件をクリア">
            ×
          </button>
        )}
      </div>
      <span className="adb-muted">
        結果は最大 100 件です。該当が 100 件を超えるときは、ランダムに選んだ 100 件と全体の件数を表示します（名簿が同じ間は同じ 100 人です）。
        利用者ごとに、一定時間内に表示できる人数（999 人）と検索回数（300 回）に上限があり、上限に達するとしばらく検索できません。空欄では検索しません。
        <br />
        単語だけを入力すると全列（氏名・氏・名・mail1・mail2・所属電話番号・所属・役職）が検索対象になります。
        「列名:キーワード」で列を指定できます（列名: 氏名 / 氏（苗字・姓も可） / 名 / mail1 / mail2 / 所属電話番号 / 所属 / 役職）。
        「mail:キーワード」はmail1・mail2の両方を対象にし、どちらかがヒットすれば表示されます。
        スペース区切りはAND検索、「or」でOR検索、「and」で明示的なAND検索になります（大文字小文字・全角半角は区別しません）。
        セミコロン「;」で区切ってもOR検索になります（スペースの有無は問いません）。「選択したアドレスをコピー」でコピーしたメールアドレスをそのまま貼り付けると、その人たちを検索できます。
        括弧 ( )（全角（）も可）で優先順位を指定できます。括弧は前後を必ずスペースで区切って単独で置いてください。キーワードにくっつけると（例: (所属:総務)）正規表現の一部として扱われ優先順位指定にはなりません（例: ( 所属:総務 or 所属:企画 ) 田中）。
        キーワードは正規表現として扱います（例: 所属:総務|企画、氏名:^田中）。不正な正規表現はそのまま文字列として検索します。
        <br />
        <strong>
          【注意】R8.11.24から、氏名の姓と名の間にスペースが入るようになりました。氏名を正規表現で検索するときは「氏名:田中\s太郎」のように「●●\s●●」の形で指定してください。
        </strong>
        <br />
        <strong>【注意】諸事情により、R8.12.10より、スプレッドシートでの出力機能は削除となりました。</strong>
      </span>
    </div>
  );
}
