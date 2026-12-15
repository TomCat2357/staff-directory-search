// 検索画面。SearchBar・ResultsToolbar・ResultsTable・Pagination を束ねる。
// 検索はサーバーで行い（useStaffSearch）、表示するページの人だけを受け取る（サーバーは返した人だけを数える）。
// ページを送って見られるのは先頭 50 件（既定。スクリプトプロパティ ADB_SEARCH_MAX_ROWS で変えられる）まで。
// 並べ替えもサーバーで行う（先頭 50 件の中を並べ替えて、そのページの分を返す）。選択・コピーは受け取った人が対象。
// 名簿はブラウザに持たないので、お気に入りの件数も出さない（検索語の定義だけを持つ）。

import { useCallback, useEffect, useMemo, useState } from "react";
import { useStaffData } from "../../app/state/StaffDataProvider.jsx";
import { useSetSelection } from "../../app/hooks/useSetSelection.js";
import { useSessionQuery } from "../../app/hooks/useSessionQuery.js";
import { useFavoriteSearches } from "../../app/hooks/useFavoriteSearches.js";
import { useStaffSearch } from "../../app/hooks/useStaffSearch.js";
import SearchBar from "./SearchBar.jsx";
import FavoritesBar from "./FavoritesBar.jsx";
import ResultsToolbar from "./ResultsToolbar.jsx";
import ResultsTable from "./ResultsTable.jsx";
import Pagination from "./Pagination.jsx";
import EmptyResults from "./EmptyResults.jsx";
import PartialResultsAlert from "./PartialResultsAlert.jsx";

export default function SearchPage() {
  const { pageSize, searchDelayMs, searchMode, error: dataError } = useStaffData();
  // 検索ワードはメモリだけに持つ（設定画面から戻っても残るが、アプリを開き直すと空から始まる）。
  const { query, setQuery } = useSessionQuery();
  // key: null は「未ソート＝サーバーが返した順のまま」を表す（その順に意味は無い）。
  // 列見出しをクリックすると handleSortToggle が実列キーをセットしてこの状態を抜ける。
  const [sort, setSort] = useState({ key: null, dir: "asc" });
  // ページは検索語・並べ替え・表示件数が変わったら 0 に戻す。効果（useEffect）で戻すと、古いページを一度取りに行って
  // 枠を使ってしまうので、変わった時点で 0 として扱う（pageState.key が今の組み合わせと違えば 0）。
  const pageKey = `${query}\u0000${sort.key}:${sort.dir}\u0000${pageSize}`;
  const [pageState, setPageState] = useState({ key: pageKey, page: 0 });
  const page = pageState.key === pageKey ? pageState.page : 0;
  const setPage = useCallback((next) => setPageState({ key: pageKey, page: next }), [pageKey]);
  const { status, rows: pageRows, total, available, loadedRows, error: searchError } = useStaffSearch(query, { page, pageSize, sort });
  const { favorites, isFull, addFavorite, removeFavorite, loaded: favoritesLoaded, syncStatus, pending: favoritesPending, retrySync } = useFavoriteSearches();
  // 現在選択中のお気に入りをボタン表示で強調するためのID。
  const [activeFavoriteId, setActiveFavoriteId] = useState(null);
  const { selected, toggle, selectAll, clearByIds } = useSetSelection();

  // 選択中のお気に入りは強調表示だけに使う。
  const activeFavorite = useMemo(
    () => favorites.find((favorite) => favorite.id === activeFavoriteId) ?? null,
    [favorites, activeFavoriteId],
  );

  // PageUp / PageDown で前へ・次へ。
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const last = Math.max(0, Math.ceil(available / pageSize) - 1);
      if (e.key === "PageDown" && page < last) {
        e.preventDefault();
        setPage(page + 1);
      } else if (e.key === "PageUp" && page > 0) {
        e.preventDefault();
        setPage(page - 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [page, pageSize, available, setPage]);

  const selectedRows = useMemo(() => loadedRows.filter((r) => selected.has(r.email)), [loadedRows, selected]);

  const handleSortToggle = (key) => {
    setSort((prev) => (prev.key === key ? { key, dir: prev.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" }));
  };

  // 検索条件を直接変更したら、お気に入りの強調表示を解除する。
  const handleQueryCommit = (next) => {
    setActiveFavoriteId(null);
    setQuery(next);
  };

  const handleAddFavorite = ({ name }) => {
    return addFavorite({ name, query });
  };

  // setQuery ではなく handleQueryCommit を通すと、直後に activeFavoriteId を消してしまう。
  const handleApplyFavorite = (favorite) => {
    setQuery(favorite.query);
    setActiveFavoriteId(favorite.id);
  };

  const handleRemoveFavorite = (id) => {
    if (id === activeFavoriteId) {
      setActiveFavoriteId(null);
    }
    removeFavorite(id);
  };

  const allVisibleSelected = pageRows.length > 0 && pageRows.every((r) => selected.has(r.email));
  const handleToggleSelectAllVisible = () => {
    const ids = pageRows.map((r) => r.email);
    if (allVisibleSelected) {
      clearByIds(ids);
    } else {
      selectAll(ids);
    }
  };

  return (
    <div>
      <SearchBar query={query} onCommit={handleQueryCommit} delayMs={searchDelayMs} mode={searchMode} />
      {dataError && (
        <div className="adb-card" style={{ color: "var(--adb-danger)", fontSize: 13 }}>
          {dataError}
        </div>
      )}
      {searchError && (
        <div className="adb-card" role="alert" style={{ color: "var(--adb-danger)", fontSize: 13 }}>
          {searchError}
        </div>
      )}
      <FavoritesBar
        favorites={favorites}
        favoriteCounts={null}
        isFull={isFull}
        query={query}
        resultCount={total}
        activeFavorite={activeFavorite}
        onAdd={handleAddFavorite}
        onApply={handleApplyFavorite}
        onRemove={handleRemoveFavorite}
        loaded={favoritesLoaded}
        syncStatus={syncStatus}
        pending={favoritesPending}
        onRetry={retrySync}
      />
      {status === "idle" ? (
        <EmptyResults mode={searchMode} />
      ) : (
        <>
          <ResultsToolbar
            total={total}
            available={available}
            searching={status === "loading"}
            selectedRows={selectedRows}
          />
          {status !== "idle" && <PartialResultsAlert total={total} available={available} />}
          {status === "done" && total === 0 && <div className="adb-card">該当する職員が見つかりませんでした。</div>}
          {available > 0 && (
            <div className={status === "loading" ? "adb-results-stale" : undefined}>
              <Pagination page={page} pageSize={pageSize} total={total} available={available} loading={status === "loading"} onPageChange={setPage} />
              <ResultsTable
                rows={pageRows}
                sort={sort}
                onSortToggle={handleSortToggle}
                selected={selected}
                onToggleSelect={toggle}
                onToggleSelectAllVisible={handleToggleSelectAllVisible}
                allVisibleSelected={allVisibleSelected}
              />
              <Pagination page={page} pageSize={pageSize} total={total} available={available} loading={status === "loading"} onPageChange={setPage} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
