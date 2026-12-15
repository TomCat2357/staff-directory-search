# ページごとの取得 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** 表示するページの人だけをサーバーから受け取り、その人だけを表示人数の上限に数える。
**Architecture:** `adbSearchStaff` に offset/limit/sort を足し、先頭 maxRows 人の中を並べ替えて切り出す。回数は直前の検索語のハッシュで判定。ブラウザは検索語ごと・並べ替えごとに受け取った行をメモリに持つ。
**Tech Stack:** GAS（V8）、React 19 + Vite、node:test（GAS はハーネスで実行）。
**Spec:** docs/superpowers/specs/2026-12-15-page-fetch-design.md

## Global Constraints
- 見られる範囲はランダム番号の先頭 maxRows 人のまま。
- 回数の判定はサーバーだけで行い、ブラウザの申告を信じない。
- エラー時は rows も total も返さない（従来どおり）。

## Review Focus
- 範囲外の offset（該当ありで空ページ）でも新しい検索語は回数に数える → gasSearch.test.js に追加。
- 不正な offset/limit/sort は BAD_REQUEST で状態を書かない → gasSearch.test.js。
- 名簿の作り直し後（generation が変わる）はブラウザの受け取り済みページを捨てる → pageCache.test.js。
- 表示件数の変更で足りない分だけ取る（重複して取らない）→ pageCache.test.js。
- 並べ替えの同点は番号順で安定 → gasSearch.test.js。

---

### Task 1: サーバー（gas/searchApi.gs・README）
- [ ] テスト: offset/limit で切り出し、返した人だけ数える／同じ検索語のページ送り・並べ替えは回数に数えず、別の検索語は数える／sort で先頭 maxRows 人の中を並べ替え（同点は番号順）／範囲外 offset は rows [] で回数は数える／不正値は BAD_REQUEST／応答に available・offset・generation。
- [ ] 実装: `AdbSearchPageParams_(payload, maxRows)`、`AdbSearchSortHits_(hits, sort)`、`AdbSearchRecord_(meta, tokens, limits, queryKey, total)`（窓の状態に lastQuery）。
- [ ] 全テスト通過・コミット。

### Task 2: ブラウザ（pageCache・useStaffSearch・画面・モック）
- [ ] `builder/src/core/pageCache.js`: `createPageCache()` → `{ reset(), missingRange(sortKey, offset, size, available) -> {offset, limit}|null, store(sortKey, response), rowsFor(sortKey, offset, size), allRows() }`。テスト pageCache.test.js。
- [ ] `useStaffSearch(query, { page, pageSize, sort })` → `{ status, rows, total, available, loadedRows, error }`。
- [ ] SearchPage・Pagination・ResultsToolbar・PartialResultsAlert・SearchBar の文言、mockSearchStaff。
- [ ] ビルド・全テスト通過・コミット。
