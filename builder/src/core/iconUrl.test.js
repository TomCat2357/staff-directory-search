import test from "node:test";
import assert from "node:assert/strict";
import { driveFileIdFromUrl, iconImageCandidates } from "./iconUrl.js";

const ID = "17zczYL3tcVS538fGYKus86jkSLRFEz7J";

test("ドライブの URL からファイル ID を取り出す（uc / file/d / open / usercontent）", () => {
  for (const url of [
    `https://drive.google.com/uc?export=view&id=${ID}&.png`,
    `https://drive.google.com/file/d/${ID}/view?usp=sharing`,
    `https://drive.google.com/open?id=${ID}`,
    `https://drive.usercontent.google.com/download?id=${ID}&export=view`,
    `https://lh3.googleusercontent.com/d/${ID}`,
    `https://lh3.googleusercontent.com/d/${ID}=w128`,
    `  https://drive.google.com/uc?id=${ID}  `,
  ]) assert.equal(driveFileIdFromUrl(url), ID, url);
  for (const url of ["", null, "x", "https://example.jp/a.png?id=abc", "http://drive.google.com/uc?id=abc", "https://drive.google.com/uc?id=a%20b", "https://drive.google.com/"]) {
    assert.equal(driveFileIdFromUrl(url), "", String(url));
  }
});

test("ドライブの URL は元の画像（透過を保つ）→ サムネイル → 元の URL の順", () => {
  const raw = `https://drive.google.com/uc?export=view&id=${ID}&.png`;
  assert.deepEqual(iconImageCandidates(raw), [
    `https://lh3.googleusercontent.com/d/${ID}`,
    `https://drive.google.com/thumbnail?id=${ID}&sz=w128`,
    raw,
  ]);
  // サーバーが整えた形（lh3 + 目印の #.png）は、元の画像を先頭に、重複なしで
  assert.deepEqual(iconImageCandidates(`https://lh3.googleusercontent.com/d/${ID}#.png`), [
    `https://lh3.googleusercontent.com/d/${ID}`,
    `https://drive.google.com/thumbnail?id=${ID}&sz=w128`,
  ]);
  assert.deepEqual(iconImageCandidates("https://example.jp/icon?x=1#.png"), ["https://example.jp/icon?x=1"]);
});

test("ドライブ以外の https はそのまま 1 件。https 以外・空は表示しない", () => {
  assert.deepEqual(iconImageCandidates(" https://example.jp/icon.png "), ["https://example.jp/icon.png"]);
  for (const v of ["", undefined, null, 1, "http://example.jp/a.png", "javascript:alert(1)", "data:image/png;base64,AAAA"]) {
    assert.deepEqual(iconImageCandidates(v), [], String(v));
  }
});
