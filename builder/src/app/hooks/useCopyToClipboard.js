import { useCallback, useEffect, useRef, useState } from "react";

/**
 * クリップボードへの書き込みを実行する純関数（React 非依存・テスト可能化のため分離）。
 *
 * writeText は呼び出し側（フック）が navigator.clipboard.writeText を渡す想定。テスト時は
 * 任意の関数（成功/失敗/未定義をシミュレートするスタブ）を渡せる。
 *
 * - writeText が無い（Clipboard API 非対応環境）→ 何もせず解決（呼び出し元 6 箇所とも
 *   これを致命的エラー扱いしていないため、silent no-op を既定の挙動とする）。
 * - writeText の呼び出し自体が同期的に throw → onError へ委譲。
 * - 返ってきた Promise が resolve → onSuccess。reject → onError。
 *
 * @param {string} text コピーするテキスト
 * @param {((text: string) => (Promise<void>|any))|undefined} writeText クリップボード書き込み関数
 * @param {(err: unknown) => void} [onError] 失敗時コールバック
 * @param {() => void} [onSuccess] 成功時コールバック
 * @returns {Promise<void>}
 */
export function performClipboardCopy(text, writeText, onError, onSuccess) {
  let result;
  try {
    result = typeof writeText === "function" ? writeText(text) : undefined;
  } catch (err) {
    onError?.(err);
    return Promise.resolve();
  }
  if (!result || typeof result.then !== "function") {
    // Clipboard API 非対応環境: 呼び出し元は元々これを致命的エラーにしていないため何もしない。
    return Promise.resolve();
  }
  return result.then(
    () => {
      onSuccess?.();
    },
    (err) => {
      onError?.(err);
    },
  );
}

/**
 * 「クリップボードへコピー + 一時的な『コピー済』表示」を共通化するフック。
 *
 * 使い方:
 *   const { copied, copiedKey, copy } = useCopyToClipboard({ resetMs: 2000, onError });
 *   copy(text);           // key 省略時は text 自体をキーにする（単一対象の画面向け）
 *   copy(text, row.id);   // key を明示（一覧の行ごとに「どれをコピーしたか」を判定する画面向け）
 *   // 表示側: copied（単一対象）/ copiedKey === row.id（複数対象）で判定する。
 *
 * - コピー成功時のみ copiedKey をセットし、resetMs 経過後に自動で null へ戻す。
 * - アンマウント後の setState を防ぐため、pending の setTimeout はアンマウント時に clear する。
 * - 失敗時の挙動（alert を出す/黙って握る）は呼び出し側が onError で選ぶ（省略時は黙って握る）。
 *
 * @param {object} [options]
 * @param {number} [options.resetMs=1500] コピー済み表示を消すまでの ms
 * @param {(err: unknown) => void} [options.onError] コピー失敗時コールバック（省略時は無視）
 * @returns {{ copied: boolean, copiedKey: (string|null), copy: (text: string, key?: string) => Promise<void> }}
 */
export function useCopyToClipboard({ resetMs = 1500, onError } = {}) {
  const [copiedKey, setCopiedKey] = useState(null);
  const timeoutRef = useRef(null);

  useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  const copy = useCallback((text, key) => {
    const resolvedKey = key === undefined ? text : key;
    const writeText = (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText)
      ? navigator.clipboard.writeText.bind(navigator.clipboard)
      : undefined;
    return performClipboardCopy(text, writeText, onError, () => {
      setCopiedKey(resolvedKey);
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      timeoutRef.current = setTimeout(() => setCopiedKey(null), resetMs);
    });
  }, [resetMs, onError]);

  return { copied: copiedKey !== null, copiedKey, copy };
}
