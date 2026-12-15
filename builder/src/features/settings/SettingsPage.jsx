import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useStaffData } from "../../app/state/StaffDataProvider.jsx";
import { getLimits } from "../../core/limits.js";
import { fetchSharedSheetStatus, resetSearchQuota } from "../../services/gasClient.js";
import { MIN_SEARCH_DELAY_MS, parseSearchDelay } from "../../core/searchDelay.js";
import { SEARCH_MODE_AUTO, SEARCH_MODE_BUTTON } from "../../core/searchMode.js";
import { describeUpdateSchedule } from "../../core/scheduleLabel.js";
import { THEMES, applyTheme, readStoredTheme } from "../../core/themes.js";

export default function SettingsPage() {
  const { sheetInfo, pageSize, setPageSize, searchDelayMs, setSearchDelayMs, searchMode, setSearchMode, error } = useStaffData();
  const autoMode = searchMode === SEARCH_MODE_AUTO;
  const limits = getLimits();

  // 名簿の更新頻度（管理者が指定スプレッドシート側で設定した値）は、設定画面を開いたときに 1 回読む。
  // 取れなければ「取得できませんでした」（他の設定は使える）。
  const [sheetStatus, setSheetStatus] = useState({ phase: "checking", info: null });
  // 検索の遅延の入力中の文字列（null のときは保存済みの値を表示）。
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

  // 検索の上限のリセット（管理者から伝えられた時限付きのキーを入れる）。phase: idle | sending | done | failed
  const [resetKey, setResetKey] = useState("");
  const [resetState, setResetState] = useState({ phase: "idle", message: "" });
  const resetSending = resetState.phase === "sending";
  const handleReset = async (e) => {
    e.preventDefault();
    if (resetSending || !resetKey.trim()) return;
    setResetState({ phase: "sending", message: "" });
    try {
      await resetSearchQuota(resetKey);
      setResetKey("");
      setResetState({ phase: "done", message: "検索の上限をリセットしました。これまでの検索の人数と回数は 0 に戻りました。" });
    } catch (err) {
      setResetState({ phase: "failed", message: err?.message || "リセットできませんでした" });
    }
  };

  const scheduleView = describeUpdateSchedule(sheetStatus.phase, sheetStatus.info);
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
          <select
            className="adb-input"
            style={{ width: 120 }}
            aria-label="1ページの表示件数"
            value={pageSize}
            onChange={(e) => setPageSize(Number(e.target.value))}
          >
            {limits.pageSizeOptions.map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
          <span>件</span>
        </div>
      </section>

      <section style={{ marginBottom: 24 }}>
        <div id="adb-search-mode-label" style={{ fontWeight: 600, marginBottom: 8 }}>検索のしかた</div>
        <div role="radiogroup" aria-labelledby="adb-search-mode-label" className="adb-col" style={{ gap: 6 }}>
          {[
            { id: SEARCH_MODE_AUTO, label: "自動で検索", desc: "入力が止まると自動で検索します（下の「検索の遅延」の時間だけ待ちます）。" },
            { id: SEARCH_MODE_BUTTON, label: "検索ボタンで検索", desc: "「検索」ボタンか Enter キーを押したときだけ検索します。入力の途中で検索しないので、検索の回数の上限を使いにくくなります。" },
          ].map((m) => (
            <label key={m.id} style={{ display: "flex", gap: 8, alignItems: "flex-start", cursor: "pointer" }}>
              <input
                type="radio"
                name="adb-search-mode"
                value={m.id}
                checked={searchMode === m.id}
                onChange={() => setSearchMode(m.id)}
                style={{ marginTop: 3 }}
              />
              <span>
                {m.label}
                <span className="adb-muted" style={{ display: "block", fontSize: 13 }}>{m.desc}</span>
              </span>
            </label>
          ))}
        </div>
        <p className="adb-muted" style={{ marginTop: 8 }}>
          この端末に覚えます。どちらのしかたでも、Enter キーですぐに検索できます。
        </p>
      </section>

      {/* 「検索ボタンで検索」のときは遅延を使わないので、欄ごとグレーアウトする（入力もできない） */}
      <section className={autoMode ? undefined : "adb-section-disabled"} aria-disabled={!autoMode} style={{ marginBottom: 24 }}>
        <div style={{ fontWeight: 600, marginBottom: 8 }}>検索の遅延</div>
        <div className="adb-row">
          <input
            type="text"
            inputMode="numeric"
            className="adb-input"
            style={{ width: 120 }}
            aria-label="検索の遅延（ミリ秒）"
            aria-invalid={delayInvalid}
            disabled={!autoMode}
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
              {MIN_SEARCH_DELAY_MS}〜{limits.searchDelayMaxMs} の整数で入力してください
            </span>
          )}
        </div>
        <p className="adb-muted" style={{ marginTop: 8 }}>
          入力が止まってから検索を送るまでの待ち時間です（既定 {limits.searchDelayDefaultMs} ミリ秒）。検索の回数には上限があるため、入力のたびには検索しません。
          {!autoMode && "（「検索ボタンで検索」のときは使いません）"}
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

      <section style={{ marginBottom: 24 }}>
        <div style={{ fontWeight: 600, marginBottom: 8 }}>検索の上限のリセット</div>
        <form className="adb-row" onSubmit={handleReset}>
          <input
            type="text"
            className="adb-input"
            style={{ width: 240 }}
            aria-label="リセットキー"
            placeholder="リセットキー"
            autoComplete="off"
            spellCheck={false}
            maxLength={200}
            value={resetKey}
            disabled={resetSending}
            onChange={(e) => {
              setResetKey(e.target.value);
              if (resetState.phase !== "sending") setResetState({ phase: "idle", message: "" });
            }}
          />
          <button type="submit" className="adb-btn" disabled={resetSending || !resetKey.trim()}>
            {resetSending ? "リセット中…" : "リセット"}
          </button>
        </form>
        {resetState.message && (
          <p
            role={resetState.phase === "failed" ? "alert" : "status"}
            style={{ marginTop: 8, color: resetState.phase === "failed" ? "var(--adb-danger)" : undefined }}
          >
            {resetState.message}
          </p>
        )}
        <p className="adb-muted" style={{ marginTop: 8 }}>
          検索の上限に達して検索できなくなったとき、管理者から伝えられたリセットキーを入れると、これまでの検索の人数と回数がすべて 0 に戻ります。キーには期限があり、1 つのキーは 1 回だけ使えます（誰かが使うと、ほかの人も使えなくなります）。
        </p>
      </section>

      <Link to="/">検索に戻る</Link>
    </div>
  );
}
