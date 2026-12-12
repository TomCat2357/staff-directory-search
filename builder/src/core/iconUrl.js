// 画面に出すアイコン（スクリプトプロパティ ADB_ICON_URL）の URL の扱い（React に依存しない）。
//
// サーバー（gas/appIcon.gs）は、ドライブのファイル ID・共有 URL を https://lh3.googleusercontent.com/d/<ID>#.png の形に整えて渡す。
// lh3.googleusercontent.com/d/<ID> は元の画像をそのまま返すので、透過 PNG の四隅も透過のまま出る。
// ドライブの共有 URL（uc?export=view&id=… など）は配信元が別サイトのページへの埋め込みを拒否するため <img> では表示できず、
// サムネイル（drive.google.com/thumbnail）は JPEG になって透過部分が黒くなる。そこで lh3 を先に試し、だめなときだけ他を試す。

const DRIVE_HOSTS = new Set(["drive.google.com", "docs.google.com", "drive.usercontent.google.com", "lh3.googleusercontent.com"]);
// サムネイルで代用するときの幅（表示は高さ 28px。高精細の画面でもぼやけない幅を頼む）。
const ICON_WIDTH = 128;

/** Google ドライブの URL からファイル ID を取り出す。ドライブの URL でない・ID が無いなら ""。 */
export function driveFileIdFromUrl(url) {
  let parsed;
  try {
    parsed = new URL(String(url ?? "").trim());
  } catch {
    return "";
  }
  if (parsed.protocol !== "https:" || !DRIVE_HOSTS.has(parsed.hostname)) return "";
  const fromQuery = parsed.hostname === "lh3.googleusercontent.com" ? "" : parsed.searchParams.get("id") || "";
  // lh3 は /d/<ID>（後ろに =w128 などの指定が付くことがある）、ドライブは /file/d/<ID>/…
  const fromPath = /\/d\/([A-Za-z0-9_-]+)/.exec(parsed.pathname)?.[1] || "";
  const id = fromQuery || fromPath;
  return /^[A-Za-z0-9_-]+$/.test(id) ? id : "";
}

/**
 * <img> に順に試す URL の一覧。https:// で始まらない値は []（表示しない）。
 * ドライブの URL は「元の画像（透過を保つ）→ サムネイル → 元の URL」の順。それ以外はそのまま 1 件。
 */
export function iconImageCandidates(url) {
  const given = typeof url === "string" ? url.trim() : "";
  if (!/^https:\/\//i.test(given)) return [];
  // 末尾の '#.png' などは、サーバーがタブのアイコン用に付けた目印（画像の取得には不要）。
  const raw = given.replace(/#\.(?:png|ico|jpe?g|gif)$/i, "");
  const id = driveFileIdFromUrl(raw);
  if (!id) return [raw];
  return [...new Set([
    `https://lh3.googleusercontent.com/d/${id}`,
    `https://drive.google.com/thumbnail?id=${id}&sz=w${ICON_WIDTH}`,
    raw,
  ])];
}
