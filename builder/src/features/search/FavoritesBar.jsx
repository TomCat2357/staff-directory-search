// お気に入り検索バー。名前付きの検索条件の登録・呼び出し・削除と、
// 現在の職員データで再計算した件数の表示を担う。

import { useState } from "react";
import OverlayDialog from "../../app/components/OverlayDialog.jsx";
import { MAX_FAVORITE_SEARCHES } from "../../core/constants.js";
import { describeFavoriteStatus } from "../../app/hooks/favoriteStore.js";

/**
 * @param {object} props
 * @param {object[]} props.favorites       登録済みのお気に入り
 * @param {Record<string, number>|null} props.favoriteCounts 現行職員データで再計算した件数（null なら件数非表示）
 * @param {boolean} props.isFull           上限に達しているか
 * @param {string} props.query             現在の検索ワード（登録対象）
 * @param {number} props.resultCount       現在の結果件数（登録時に見せる件数）
 * @param {object|null} props.activeFavorite 表示中のお気に入り（ライブ検索中は null）
 * @param {(params: {name: string}) => void} props.onAdd
 * @param {(favorite: object) => void} props.onApply
 * @param {(id: string) => void} props.onRemove
 * @param {boolean} props.loaded          サーバーからお気に入りを読めたか（読めないときは使えない）
 * @param {string} props.syncStatus       保存の状態（favoriteStore）
 * @param {boolean} props.pending         サーバーに未保存の変更があるか
 * @param {() => void} props.onRetry      保存・読み込みの再試行
 */
export default function FavoritesBar({
  favorites,
  favoriteCounts,
  isFull,
  query,
  resultCount,
  activeFavorite,
  onAdd,
  onApply,
  onRemove,
  loaded,
  syncStatus,
  pending,
  onRetry,
}) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [name, setName] = useState("");

  const canAdd = loaded && Boolean(query) && !isFull;
  const status = describeFavoriteStatus({ loaded, syncStatus, pending });

  const handleOpenDialog = () => {
    setName(query);
    setDialogOpen(true);
  };

  const handleSubmit = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (await onAdd({ name: trimmed })) setDialogOpen(false);
  };

  const footer = (
    <>
      <button type="button" className="adb-btn adb-btn-sm" onClick={() => setDialogOpen(false)}>
        キャンセル
      </button>
      <button
        type="button"
        className="adb-btn adb-btn-primary adb-btn-sm"
        onClick={handleSubmit}
        disabled={!name.trim()}
      >
        登録する
      </button>
    </>
  );

  return (
    <div className="adb-col" style={{ gap: 6, marginBottom: 12 }}>
      <div className="adb-row" style={{ flexWrap: "wrap" }}>
        <button type="button" className="adb-btn adb-btn-sm" onClick={handleOpenDialog} disabled={!canAdd}>
          ★ お気に入りに登録
        </button>
        {favorites.map((favorite) => {
          const isActive = activeFavorite?.id === favorite.id;
          // favoriteCounts が null（名簿をまだ読み込めていない）なら件数は出さない。
          const resultCount = favoriteCounts ? (favoriteCounts[favorite.id] ?? 0) : null;
          return (
            <span key={favorite.id} className="adb-row" style={{ gap: 4 }}>
              <button
                type="button"
                className={`adb-btn adb-btn-sm${isActive ? " adb-btn-primary" : ""}`}
                onClick={() => onApply(favorite)}
                title={`検索ワード: ${favorite.query}`}
              >
                {favorite.name}{resultCount === null ? "" : `（${resultCount}件）`}
              </button>
              <button
                type="button"
                className="adb-btn adb-btn-sm adb-btn-danger"
                onClick={() => onRemove(favorite.id)}
                aria-label={`お気に入り「${favorite.name}」を削除`}
                title="削除"
              >
                ×
              </button>
            </span>
          );
        })}
      </div>

      {status.kind !== "none" && (
        <div className="adb-row">
          <span className="adb-muted" role="status">{status.message}</span>
          {status.canRetry && (
            <button type="button" className="adb-btn adb-btn-sm" onClick={onRetry}>再試行</button>
          )}
        </div>
      )}

      {isFull && (
        <span className="adb-muted">
          お気に入りは{MAX_FAVORITE_SEARCHES}件までです。不要なものを削除してから登録してください。
        </span>
      )}

      <OverlayDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title="お気に入りに登録"
        footer={footer}
      >
        <span className="adb-muted">
          検索ワード「{query}」を保存します。現在の該当件数は <strong>{resultCount}</strong> 件です。
        </span>
        <input
          type="text"
          className="adb-input"
          placeholder="お気に入りの名前（例: 総務課メンバー）"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
        />
      </OverlayDialog>
    </div>
  );
}
