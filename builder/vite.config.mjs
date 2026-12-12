import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const readable = process.env.ADB_READABLE === "1";

// 出力に残る非ASCII（BMP 外＝サロゲートペアを含む）を \uXXXX へ退避するヘルパー。
// コード単位（UTF-16）で 1 文字ずつ escape するので、文字列 / テンプレート / 正規表現リテラル /
// 識別子のいずれに現れても JS として等価なまま完全 ASCII になる。
const escapeNonAscii = (code) =>
  code.replace(/[^\x00-\x7f]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));

// GAS HtmlService は配信時に BMP 外（サロゲートペア）文字を化けさせる。builder/src には日本語
// ラベルが多数含まれるため、最終チャンクを完全 ASCII 化してから HTML へ埋め込む。
//
// 反映先は vite-plugin-singlefile が generateBundle(enforce:"post") で読む chunk.code。singlefile は
// この chunk.code を replaceScript で HTML へインライン化し、その際 __VITE_PRELOAD__ マーカーも
// void 0 へ置換する（＝動的 import の preload 対策は singlefile 側が担うため、ここでは不要）。
// singlefile がインライン化する *前* に chunk.code を書き換える必要があるので、本 plugin も
// enforce:"post" とし、plugins 配列で viteSingleFile より前に置く（post 同士は配列順に実行される）。
// ※ Rolldown では renderChunk の戻り値が singlefile の読む chunk.code に反映されないため、
//   generateBundle で直接 chunk.code を書き換えている（renderChunk 方式は不可）。
const finalizeAsciiChunk = () => ({
  name: "adb:finalize-ascii-chunk",
  enforce: "post",
  generateBundle(_options, bundle) {
    for (const fileName of Object.keys(bundle)) {
      const chunk = bundle[fileName];
      if (!chunk || chunk.type !== "chunk" || typeof chunk.code !== "string") continue;
      chunk.code = escapeNonAscii(chunk.code);
    }
  },
});

export default defineConfig({
  plugins: [react(), finalizeAsciiChunk(), viteSingleFile()],
  root: "./",
  build: {
    outDir: "../dist",
    emptyOutDir: true,
    sourcemap: readable ? "inline" : false,
    minify: !readable,
    // エントリ HTML は `Index.html`（大文字 I）。Vite 既定の `index.html` 探索は
    // 大文字小文字を区別する Linux（CI/コンテナ）で解決に失敗するため、明示指定する。
    rollupOptions: {
      input: path.resolve(here, "Index.html"),
    },
  },
});
