import { useEffect, useRef, useState } from "react";

// 検索バー用の遅延コミットフック。入力表示は即時、検索実行（onCommit）だけを遅延する。
// IME 変換中（compositionstart〜compositionend）はスケジュールせず、確定時にのみ実行する。
// manual が true（検索ボタンのモード）のときは自動では実行せず、commitNow を呼んだときだけ実行する。
export function useDebouncedSearchInput({ value, onCommit, delayMs = 0, manual = false }) {
  const [inputValue, setInputValue] = useState(value);
  const composingRef = useRef(false);
  const timerRef = useRef(null);
  const lastCommittedRef = useRef(value);
  const onCommitRef = useRef(onCommit);
  const inputValueRef = useRef(value);

  const setInput = (next) => {
    inputValueRef.current = next;
    setInputValue(next);
  };

  useEffect(() => {
    onCommitRef.current = onCommit;
  }, [onCommit]);

  // 外部 value（URL の q など）が自分のコミット以外で変わったら表示へ同期する。
  useEffect(() => {
    if (value !== lastCommittedRef.current) {
      // 待ち時間中の入力（お気に入りを押す前に打っていた分など）が後から外部の値を上書きしないよう捨てる。
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      lastCommittedRef.current = value;
      setInput(value);
    }
  }, [value]);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  const commit = (next) => {
    lastCommittedRef.current = next;
    onCommitRef.current?.(next);
  };

  const schedule = (next) => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (manual) return;
    const delay = Number(delayMs) > 0 ? Number(delayMs) : 0;
    if (delay <= 0) {
      commit(next);
      return;
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      commit(next);
    }, delay);
  };

  const commitNow = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    commit(inputValueRef.current);
  };

  const handleChange = (next) => {
    setInput(next);
    if (composingRef.current) return;
    schedule(next);
  };

  const handleCompositionStart = () => {
    composingRef.current = true;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const handleCompositionEnd = (next) => {
    composingRef.current = false;
    setInput(next);
    schedule(next);
  };

  return { inputValue, handleChange, handleCompositionStart, handleCompositionEnd, commitNow };
}
