// お気に入りと最後の検索語をブラウザへ永続化しない方針の検証（書き込み経路が残っていないこと）。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const SRC = fileURLToPath(new URL("../../", import.meta.url));
const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : [path];
});
const files = walk(SRC).filter((p) => /\.(js|jsx)$/.test(p) && !p.endsWith(".test.js"));
const read = (p) => readFileSync(p, "utf8");
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const base = (p) => p.split(/[\\/]/).pop();

test("お気に入りと最後の検索語の処理は IndexedDB / localStorage / sessionStorage を使わない", () => {
  const targets = files.filter((p) => /favorite/i.test(base(p)) || ["FavoritesBar.jsx", "usePersistedQuery.js", "lastQuerySync.js"].includes(base(p)));
  assert.ok(targets.length >= 5, targets.join());
  for (const p of targets) assert.ok(!/indexedDB|localStorage|sessionStorage/.test(stripComments(read(p))), p);
});

test("名簿・お気に入りの旧保存キーを使うコードは無い", () => {
  for (const p of files) {
    assert.ok(!/favoriteSyncState|favoriteSearches|favoriteMigration|staffVault/.test(stripComments(read(p))), p);
  }
});

test("お気に入りの同期は beforeunload で未保存を警告し、通知は BroadcastChannel のみ", () => {
  const hook = read(join(SRC, "app/hooks/useFavoriteSearches.js"));
  assert.ok(/addEventListener\("beforeunload"/.test(hook));
  assert.ok(/new BroadcastChannel\(name\)/.test(hook));
});
