// createPortal で body 直下に出す軽量モーダル。Escape キー／オーバーレイ（外側）
// クリックで閉じる。nested_form_builder の OverlayDialog を addressDB のテーマに合わせて簡略化したもの。

import { useEffect } from "react";
import { createPortal } from "react-dom";

/**
 * @param {object} props
 * @param {boolean} props.open        表示制御
 * @param {() => void} props.onClose  閉じるコールバック
 * @param {string} props.title        ヘッダー左のタイトル
 * @param {React.ReactNode} props.children 本文
 * @param {React.ReactNode} [props.footer] フッター（操作ボタン列）
 */
export default function OverlayDialog({ open, onClose, title, children, footer }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      // IME 変換中の Escape は変換キャンセルなのでダイアログは閉じない
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="adb-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="adb-dialog" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="adb-dialog-header">
          <h3 className="adb-dialog-title">{title}</h3>
          <button type="button" className="adb-dialog-close" onClick={() => onClose?.()} aria-label="閉じる">
            ✕
          </button>
        </div>
        <div className="adb-dialog-body">{children}</div>
        {footer && <div className="adb-dialog-footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
