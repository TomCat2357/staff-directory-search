/**
 * 設定と起動情報の Context Provider。名簿はブラウザのメモリにも端末にも置かない（検索はサーバーで行う。services/gasClient.js の searchStaff）。
 *
 * 持つのは、この端末の設定（表示件数・検索の遅延・検索のモード。localStorage）と、起動情報（指定スプレッドシートの有無と更新日時）だけ。
 * 起動情報は doGet が差し込んだ値（readBootInfo）を使い、無ければ fetchSharedSheetInfo で取る。
 * 指定スプレッドシートの URL が未設定・情報が取れないときは、理由を error に出す。
 */

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { parsePageSize, readStoredPageSize, writeStoredPageSize } from "../../core/pageSize.js";
import { parseSearchDelay, readStoredSearchDelay, writeStoredSearchDelay } from "../../core/searchDelay.js";
import { parseSearchMode, readStoredSearchMode, writeStoredSearchMode } from "../../core/searchMode.js";
import { hasScriptRun, fetchSharedSheetInfo, readBootInfo } from "../../services/gasClient.js";
import { toSheetInfo } from "../../core/sheetUrl.js";

const StaffDataContext = createContext(null);

export const NOT_CONFIGURED_MESSAGE = "指定スプレッドシートが未設定です。管理者に連絡してください";

// 起動情報が取れないとき（GAS 上）は URL の有無が分からないので「設定済み」として続ける（検索に失敗すればその理由が出る）。
const initialSheetInfo = () => {
  const boot = readBootInfo();
  return boot ? toSheetInfo(boot) : { sheetConfigured: Boolean(hasScriptRun()), sheetUpdatedAt: "" };
};

export function StaffDataProvider({ children }) {
  const [sheetInfo, setSheetInfo] = useState(initialSheetInfo);
  const [pageSize, setPageSizeState] = useState(readStoredPageSize);
  const [searchDelayMs, setSearchDelayMsState] = useState(readStoredSearchDelay);
  const [searchMode, setSearchModeState] = useState(readStoredSearchMode);
  const [error, setError] = useState(() => (sheetInfo.sheetConfigured || !hasScriptRun() ? null : NOT_CONFIGURED_MESSAGE));

  // 起動情報が差し込まれていないときだけ、サーバーへ取りに行く。
  useEffect(() => {
    if (readBootInfo() || !hasScriptRun()) return undefined;
    let cancelled = false;
    fetchSharedSheetInfo()
      .then((info) => {
        if (cancelled) return;
        setSheetInfo(info);
        setError(info.sheetConfigured ? null : NOT_CONFIGURED_MESSAGE);
      })
      .catch(() => { if (!cancelled) setError("指定スプレッドシートの情報を取得できませんでした"); });
    return () => { cancelled = true; };
  }, []);

  const setPageSize = useCallback((value) => {
    if (parsePageSize(value) !== value) return; // 選択肢（既定 10・15・20・50）以外は受け付けない
    setPageSizeState(value);
    writeStoredPageSize(value);
  }, []);

  const setSearchDelayMs = useCallback((value) => {
    if (parseSearchDelay(value) !== value) return; // 0〜最大（既定 5000）の整数以外は受け付けない
    setSearchDelayMsState(value);
    writeStoredSearchDelay(value);
  }, []);

  const setSearchMode = useCallback((value) => {
    if (parseSearchMode(value) !== value) return; // "auto"・"button" 以外は受け付けない
    setSearchModeState(value);
    writeStoredSearchMode(value);
  }, []);

  const value = { sheetInfo, pageSize, setPageSize, searchDelayMs, setSearchDelayMs, searchMode, setSearchMode, error };
  return <StaffDataContext.Provider value={value}>{children}</StaffDataContext.Provider>;
}

export function useStaffData() {
  const ctx = useContext(StaffDataContext);
  if (!ctx) throw new Error("useStaffData は StaffDataProvider の内側で使ってください");
  return ctx;
}
