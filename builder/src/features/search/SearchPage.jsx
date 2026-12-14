// 検索画面。SearchBar・ResultsToolbar・ResultsTable・Pagination を束ねる。
// 検索はサーバーで行い（useStaffSearch）、返ってきた最大 50 件（既定。スクリプトプロパティ ADB_SEARCH_MAX_ROWS で変えられる）を、この画面でソート・ページング・選択・コピーする。
// 名簿はブラウザに持たないので、お気に入りの件数も出さない（検索語の定義だけを持つ）。

import { useEffect, useMemo, useState } from "react";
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
  const { status, rows, total, error: searchError } = useStaffSearch(query);
  const { favorites, isFull, addFavorite, removeFavorite, loaded: favoritesLoaded, syncStatus, pending: favoritesPending, retrySync } = useFavoriteSearches();
  // 現在選択中のお気に入りをボタン表示で強調するためのID。
  const [activeFavoriteId, setActiveFavoriteId] = useState(null);
  // key: null は「未ソート＝サーバーが返した順のまま」を表す（その順に意味は無い）。
  // 列見出しをクリックすると handleSortToggle が実列キーをセットしてこの状態を抜ける。
  const [sort, setSort] = useState({ key: null, dir: "asc" });
  const [page, setPage] = useState(0);
  const { selected, toggle, selectAll, clearByIds } = useSetSelection();

  // 選択中のお気に入りは強調表示だけに使う。
  const activeFavorite = useMemo(
    () => favorites.find((favorite) => favorite.id === activeFavoriteId) ?? null,
    [favorites, activeFavoriteId],
  );

  const sorted = useMemo(() => {
    if (!sort.key) return rows;
    const copy = [...rows];
    copy.sort((a, b) => {
      const cmp = String(a[sort.key] ?? "").localeCompare(String(b[sort.key] ?? ""), "ja");
      return sort.dir === "asc" ? cmp : -cmp;
    });
    return copy;
  }, [rows, sort]);

  useEffect(() => {
    setPage(0);
  }, [rows, sort, pageSize]);

  // PageUp / PageDown で前へ・次へ。
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const last = Math.max(0, Math.ceil(sorted.length / pageSize) - 1);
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
  }, [page, pageSize, sorted.length]);

  const pageRows = sorted.slice(page * pageSize, (page + 1) * pageSize);
  const selectedRows = useMemo(() => sorted.filter((r) => selected.has(r.email)), [sorted, selected]);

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
            shownCount={rows.length}
            searching={status === "loading"}
            selectedRows={selectedRows}
          />
          {status === "done" && <PartialResultsAlert total={total} shownCount={rows.length} />}
          {status === "done" && rows.length === 0 && <div className="adb-card">該当する職員が見つかりませんでした。</div>}
          {rows.length > 0 && (
            <div className={status === "loading" ? "adb-results-stale" : undefined}>
              <Pagination page={page} pageSize={pageSize} total={sorted.length} onPageChange={setPage} />
              <ResultsTable
                rows={pageRows}
                sort={sort}
                onSortToggle={handleSortToggle}
                selected={selected}
                onToggleSelect={toggle}
                onToggleSelectAllVisible={handleToggleSelectAllVisible}
                allVisibleSelected={allVisibleSelected}
              />
              <Pagination page={page} pageSize={pageSize} total={sorted.length} onPageChange={setPage} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
