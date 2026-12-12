import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useStaffData } from "../../app/state/StaffDataProvider.jsx";
import { MIN_PAGE_SIZE, MAX_PAGE_SIZE } from "../../core/constants.js";
import { parsePageSize } from "../../core/pageSize.js";
import { fetchSharedSheetStatus } from "../../services/gasClient.js";
import { MIN_SEARCH_DELAY_MS, MAX_SEARCH_DELAY_MS, parseSearchDelay } from "../../core/searchDelay.js";
import { describeUpdateSchedule } from "../../core/scheduleLabel.js";
import { THEMES, applyTheme, readStoredTheme } from "../../core/themes.js";

export default function SettingsPage() {
  const { sheetInfo, pageSize, setPageSize, searchDelayMs, setSearchDelayMs, error } = useStaffData();

  // 名簿の更新頻度（管理者が指定スプレッドシート側で設定した値）は、設定画面を開いたときに 1 回読む。
  // 取れなければ「取得できませんでした」（他の設定は使える）。
  const [sheetStatus, setSheetStatus] = useState({ phase: "checking", info: null });
  // 表示件数の入力中の文字列（null のときは保存済みの値を表示）。
  const [pageSizeDraft, setPageSizeDraft] = useState(null);
  // 検索の遅延の入力中の文字列（同上）。
  const [delayDraft, setDelayDraft] = useState(null);
  useEffect(() => {
    let cancelled = false;
    fetchSharedSheetStatus()
      .then((info) => { if (!cancelled) setSheetStatus({ phase: "done", info }); })
      .catch(() => { if (!cancelled) setSheetStatus({ phase: "done", info: null }); });
    return () => { cancelled = true; };
  }, [sheetInfo.sheetUpdatedAt]);

  // デザイン（テーマ）。この端末の localStorage に覚える。
  const [theme, setTheme] = useState(readStoredTheme);
  const handleSelectTheme = (id) => setTheme(applyTheme(id));

  const scheduleView = describeUpdateSchedule(sheetStatus.phase, sheetStatus.info);
  const currentPageSize = pageSize;
  const parsedPageSizeDraft = pageSizeDraft === null ? currentPageSize : parsePageSize(pageSizeDraft);
  const pageSizeInvalid = parsedPageSizeDraft === null;

  // 入力欄を離れたとき・Enter で確定する。不正な値なら保存せず、エラーを出したまま入力を残す。
  const commitPageSize = () => {
    if (pageSizeDraft === null || pageSizeInvalid) return;
    if (parsedPageSizeDraft !== currentPageSize) setPageSize(parsedPageSizeDraft);
    setPageSizeDraft(null);
  };

  const parsedDelayDraft = delayDraft === null ? searchDelayMs : parseSearchDelay(delayDraft);
  const delayInvalid = parsedDelayDraft === null;
  const commitDelay = () => {
    if (delayDraft === null || delayInvalid) return;
    if (parsedDelayDraft !== searchDelayMs) setSearchDelayMs(parsedDelayDraft);
    setDelayDraft(null);
  };

  return (
    <div className="adb-card" style={{ maxWidth: 640, margin: "24px auto", padding: 24 }}>
      <div style={{ marginBottom: 12 }}>
        <Link to="/">検索に戻る</Link>
      </div>
      <h1 style={{ fontSize: 18, margin: "0 0 20px" }}>設定</h1>

      <section style={{ marginBottom: 24 }}>
        <div style={{ fontWeight: 600, marginBottom: 8 }}>名簿の更新頻度</div>
        <div className="adb-col" style={{ gap: 4 }}>
          <div className="adb-muted">{scheduleView.scheduleText}</div>
          {scheduleView.updatedText && <div className="adb-muted">{scheduleView.updatedText}</div>}
          <div className="adb-muted">名簿はサーバーのキャッシュに最長 6 時間置かれるため、管理者が更新してから検索に反映されるまで最長 6 時間かかります。</div>
          {error && <div className="adb-muted" style={{ color: "var(--adb-danger)" }}>{error}</div>}
        </div>
      </section>

      <section style={{ marginBottom: 24 }}>
        <div style={{ fontWeight: 600, marginBottom: 8 }}>1ページの表示件数</div>
        <div className="adb-row">
          <input
            type="text"
            inputMode="numeric"
            className="adb-input"
            style={{ width: 120 }}
            aria-label="1ページの表示件数"
            aria-invalid={pageSizeInvalid}
            value={pageSizeDraft ?? String(currentPageSize)}
            onChange={(e) => setPageSizeDraft(e.target.value)}
            onBlur={commitPageSize}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitPageSize();
            }}
          />
          <span>件</span>
          {pageSizeInvalid && (
            <span role="alert" style={{ color: "var(--adb-danger)" }}>
              {MIN_PAGE_SIZE}〜{MAX_PAGE_SIZE} の整数で入力してください
            </span>
          )}
        </div>
      </section>

      <section style={{ marginBottom: 24 }}>
        <div style={{ fontWeight: 600, marginBottom: 8 }}>検索の遅延</div>
        <div className="adb-row">
          <input
            type="text"
            inputMode="numeric"
            className="adb-input"
            style={{ width: 120 }}
            aria-label="検索の遅延（ミリ秒）"
            aria-invalid={delayInvalid}
            value={delayDraft ?? String(searchDelayMs)}
            onChange={(e) => setDelayDraft(e.target.value)}
            onBlur={commitDelay}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitDelay();
            }}
          />
          <span>ミリ秒</span>
          {delayInvalid && (
            <span role="alert" style={{ color: "var(--adb-danger)" }}>
              {MIN_SEARCH_DELAY_MS}〜{MAX_SEARCH_DELAY_MS} の整数で入力してください
            </span>
          )}
        </div>
        <p className="adb-muted" style={{ marginTop: 8 }}>
          入力が止まってから検索を送るまでの待ち時間です（既定 800 ミリ秒）。検索の回数には上限があるため、入力のたびには検索しません。
        </p>
      </section>

      <section style={{ marginBottom: 24 }}>
        <div style={{ fontWeight: 600, marginBottom: 8 }}>デザイン</div>
        <div role="radiogroup" aria-label="デザイン" className="adb-theme-grid">
          {THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={theme === t.id}
              title={t.desc}
              className="adb-theme-option"
              onClick={() => handleSelectTheme(t.id)}
            >
              <span aria-hidden="true" className="adb-theme-swatch" style={{ background: t.swatch.bg }}>
                <span style={{ display: "block", height: 12, background: t.swatch.header, borderBottom: "1px solid rgba(0,0,0,.08)" }} />
                <span style={{ display: "flex", alignItems: "flex-end", gap: 4, padding: 6 }}>
                  <span style={{ width: 28, height: 18, borderRadius: 2, background: t.swatch.card, border: "1px solid rgba(0,0,0,.12)" }} />
                  <span style={{ width: 28, height: 8, borderRadius: 2, marginLeft: "auto", background: t.swatch.accent }} />
                </span>
              </span>
              {t.label}
            </button>
          ))}
        </div>
        <p className="adb-muted" style={{ marginTop: 8 }}>
          画面の配色を選びます（この端末に覚えます）。「標準」は従来の見た目です。
        </p>
      </section>

      <Link to="/">検索に戻る</Link>
    </div>
  );
}
