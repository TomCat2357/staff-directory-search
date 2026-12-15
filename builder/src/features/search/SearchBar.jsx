// 検索バー。IME変換中はコミットしない（useDebouncedSearchInput 側で対応済み）。
// 検索のモード（設定画面で選ぶ）:
// - 自動: 入力が止まってから（設定の遅延ミリ秒後に）サーバーで検索する。
// - 検索ボタン: 「検索」ボタンか Enter キーを押したときだけ検索する。
// どちらのモードでも Enter キーですぐに検索できる（IME の変換確定の Enter は除く）。空欄では検索しない。

import { useDebouncedSearchInput } from "../../app/hooks/useDebouncedSearchInput.js";
import { SEARCH_MODE_BUTTON } from "../../core/searchMode.js";
import { getLimits } from "../../core/limits.js";

export default function SearchBar({ query, onCommit, delayMs, mode }) {
  const manual = mode === SEARCH_MODE_BUTTON;
  const { maxRows } = getLimits();
  const { inputValue, handleChange, handleCompositionStart, handleCompositionEnd, commitNow } =
    useDebouncedSearchInput({ value: query, onCommit, delayMs, manual });

  const handleKeyDown = (e) => {
    // 変換確定の Enter（isComposing / keyCode 229）では検索しない。
    if (e.key !== "Enter" || e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    commitNow();
  };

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
          onKeyDown={handleKeyDown}
          aria-label="検索語"
        />
        {inputValue && (
          <button type="button" className="adb-btn adb-btn-sm" onClick={handleClear} aria-label="検索条件をクリア">
            ×
          </button>
        )}
        {manual && (
          <button type="button" className="adb-btn adb-btn-primary" onClick={commitNow}>
            検索
          </button>
        )}
      </div>
      <details className="adb-muted">
        <summary style={{ cursor: "pointer" }}>検索のしかた</summary>
        <ul className="adb-help-list">
          <li>スペースで区切ると絞り込みます（例: <code>総務課 田中</code>）。</li>
          <li>「;」（セミコロン）で区切ると、複数の人を一度に探せます（例: <code>田中;佐藤</code>）。コピーしたメールアドレスを貼り付けても探せます。</li>
          <li>ページを送って見られるのは先頭の {maxRows} 件までです。多いときは条件を足して絞り込んでください。表示したページの人だけを検索の上限に数えます。</li>
        </ul>
        <details className="adb-help-advanced">
        <summary style={{ cursor: "pointer" }}>詳しい書き方（担当者向け）</summary>
        単語だけを入力すると全列（氏名・氏・名・mail1・mail2・所属電話番号・所属・役職）が検索対象になります。
        「列名:キーワード」で列を指定できます（列名: 氏名 / 氏（苗字・姓も可） / 名 / mail1 / mail2 / 所属電話番号 / 所属 / 役職）。
        「mail:キーワード」はmail1・mail2の両方を対象にし、どちらかがヒットすれば表示されます。
        スペース区切りはAND検索、「or」でOR検索、「and」で明示的なAND検索になります（大文字小文字・全角半角は区別しません）。
        セミコロン「;」で区切ってもOR検索になります（スペースの有無は問いません）。「選択したアドレスをコピー」でコピーしたメールアドレスをそのまま貼り付けると、その人たちを検索できます。
        括弧 ( )（全角（）も可）で優先順位を指定できます（例: (所属:総務 or 所属:企画) 田中）。キーワードにくっつけても、スペースで区切っても構いません。対応する括弧が無い ( や ) は、検索語の一部として扱います。キーワードの途中の括弧（例: 所属:(総務|企画)課）は正規表現の一部です。
        キーワードは正規表現として扱います（例: 所属:総務|企画、氏名:^田中）。不正な正規表現はそのまま文字列として検索します。
        スペースは検索語の区切りになるため、スペースを挟む文字列を探すときはスペースの代わりに \s と書いてください（例: 氏名:田中\s太郎）。
        時間がかかりすぎるおそれのある正規表現（繰り返しを入れ子にしたもの（例: (a+)+）、後方参照、200 文字を超えるもの、{"* + ? {1,3}"} のような回数の決まっていない繰り返しを 4 個以上使うものなど）は、正規表現ではなくそのままの文字列として検索します。
        </details>
      </details>
    </div>
  );
}
