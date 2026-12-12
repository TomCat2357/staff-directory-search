import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { THEMES, THEME_STORAGE_KEY, applyTheme, normalizeTheme, readStoredTheme } from "./themes.js";

const css = readFileSync(new URL("../app/theme/themes.css", import.meta.url), "utf8");

test("テーマの一覧と CSS の配色ブロックは過不足なく対応する（標準は CSS を持たない）", () => {
  const inCss = [...new Set([...css.matchAll(/^\[data-theme="([a-z]+)"\] \{/gm)].map((m) => m[1]))].sort();
  const listed = THEMES.map((t) => t.id).filter((id) => id !== "standard").sort();
  assert.deepEqual(inCss, listed);
  assert.equal(new Set(THEMES.map((t) => t.id)).size, THEMES.length);
  for (const t of THEMES) assert.ok(t.label && t.swatch.header && t.swatch.bg && t.swatch.card && t.swatch.accent, t.id);
});

test("CSS が参照する配色の変数は、既定値（:root）に全部ある", () => {
  const root = css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {")));
  const mapping = css.slice(css.indexOf('html[data-theme]:not([data-theme="standard"])'));
  for (const m of mapping.matchAll(/var\((--(?:c|r|hdr|title)[\w-]*)/g)) assert.ok(root.includes(`${m[1]}:`), m[1]);
});

test("廃止 ID は読み替え、未知の値は標準", () => {
  assert.equal(normalizeTheme("g"), "g");
  assert.equal(normalizeTheme("a"), "standard");
  assert.equal(normalizeTheme("c"), "h");
  for (const v of [undefined, null, "", "zzz", 1, {}]) assert.equal(normalizeTheme(v), "standard");
});

test("適用すると <html data-theme> と localStorage に入る。保存に失敗しても見た目は変える", () => {
  const attrs = {};
  const root = { setAttribute: (k, v) => { attrs[k] = v; } };
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  assert.equal(applyTheme("n", { root, storage }), "n");
  assert.equal(attrs["data-theme"], "n");
  assert.equal(store.get(THEME_STORAGE_KEY), "n");
  assert.equal(readStoredTheme(storage), "n");
  assert.equal(applyTheme("bogus", { root, storage }), "standard");
  const broken = { getItem() { throw new Error("x"); }, setItem() { throw new Error("x"); } };
  assert.equal(applyTheme("g", { root, storage: broken }), "g");
  assert.equal(attrs["data-theme"], "g");
  assert.equal(readStoredTheme(broken), "standard");
});
