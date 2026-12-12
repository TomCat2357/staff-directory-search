// 起動時のお知らせ。doGet が差し込んだお知らせ（window.__ADB_NOTICE__）を起動時に 1 回だけ出す。
// 「今後このお知らせを表示しない」にチェックして閉じると、サーバーにお知らせの ID を保存する（同じお知らせは次回から出ない）。
// チェックせずに閉じたときは、次に開いたときにもう一度出る。保存に失敗しても画面は閉じる（次回また出るだけ）。

import { useCallback, useState } from "react";
import OverlayDialog from "../../app/components/OverlayDialog.jsx";
import { dismissNotice, readNotice } from "../../services/gasClient.js";

export default function NoticeDialog() {
  const [notice, setNotice] = useState(() => readNotice());
  const [dontShow, setDontShow] = useState(false);

  const handleClose = useCallback(() => {
    if (notice && dontShow) dismissNotice(notice.id).catch(() => {});
    setNotice(null);
  }, [notice, dontShow]);

  if (!notice) return null;

  const footer = (
    <>
      <label className="adb-notice-dontshow">
        <input type="checkbox" checked={dontShow} onChange={(e) => setDontShow(e.target.checked)} />
        今後このお知らせを表示しない
      </label>
      <button type="button" className="adb-btn adb-btn-primary adb-btn-sm" onClick={handleClose} autoFocus>
        閉じる
      </button>
    </>
  );

  return (
    <OverlayDialog open onClose={handleClose} title={notice.title} footer={footer}>
      <div className="adb-notice-body">{notice.body}</div>
    </OverlayDialog>
  );
}
