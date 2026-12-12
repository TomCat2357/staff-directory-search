// 表示テーマ（デザイン）の一覧と適用。配色は app/theme/themes.css。ID・名前の一覧はこのファイル。
// 選んだテーマはこの端末の localStorage（AddressDB.theme）に覚える（個人情報ではない表示設定）。
// <html data-theme="…"> へ反映する。「標準」は従来の見た目のまま。

export const THEME_STORAGE_KEY = "AddressDB.theme";
export const DEFAULT_THEME = "standard";

// swatch は設定画面の見本用（header = ヘッダー、bg = 地、card = カード、accent = アクセント）。
export const THEMES = [
  { id: "standard", label: "標準", desc: "従来の配色です。", swatch: { header: "#ffffff", bg: "#f7f8fa", card: "#ffffff", accent: "#2563eb" } },
  { id: "b", label: "墨と紙", desc: "墨紺のヘッダーと生成りの紙。タイトルは明朝体。", swatch: { header: "#1f2a44", bg: "#f6f3ec", card: "#fffdf8", accent: "#3b4a7a" } },
  { id: "d", label: "腐海", desc: "深い森の青緑と、静かに舞う胞子の色。差し色に警戒色の赤。", swatch: { header: "#133836", bg: "#e4efee", card: "#fcfefd", accent: "#087a94" } },
  { id: "e", label: "紅", desc: "臙脂のヘッダーと、温かみのある淡い地。", swatch: { header: "#7a1424", bg: "#f7f1ee", card: "#fffdfb", accent: "#a41c34" } },
  { id: "f", label: "山吹", desc: "山吹色のヘッダーとクリーム色の地。", swatch: { header: "#f5b210", bg: "#faf5e4", card: "#fffdf6", accent: "#8c5808" } },
  { id: "h", label: "深い森", desc: "針葉樹の深緑と苔の地。", swatch: { header: "#1f3d2b", bg: "#eef2ec", card: "#fbfcf9", accent: "#2f6b3f" } },
  { id: "j", label: "藤", desc: "深い藤紫のヘッダーと淡いラベンダーの地。タイトルは明朝体。", swatch: { header: "#4a3a74", bg: "#f3f0f9", card: "#fefdff", accent: "#5c4496" } },
  { id: "k", label: "桜", desc: "淡い桜色のヘッダーと、ほんのり桜色の地。丸みのある角。", swatch: { header: "#fbe9ee", bg: "#fbf4f6", card: "#fffdfe", accent: "#bc3260" } },
  { id: "l", label: "珈琲", desc: "深い焙煎色のヘッダーとミルクティー色の地。", swatch: { header: "#3b2a20", bg: "#f3ede2", card: "#fffdfa", accent: "#965824" } },
  { id: "m", label: "モノクロ", desc: "色を抑えた白黒。いちばん素っ気ない配色。", swatch: { header: "#ffffff", bg: "#f5f5f5", card: "#ffffff", accent: "#262626" } },
  { id: "o", label: "群青", desc: "群青のヘッダーと、海辺の淡い水色の地。", swatch: { header: "#123b6e", bg: "#eef4f8", card: "#fbfdfe", accent: "#1d5a9e" } },
  { id: "i", label: "クリスマス", desc: "常緑樹のヘッダーに舞う雪、柊の赤と金の飾り。", swatch: { header: "#14532d", bg: "#f8f6f2", card: "#fffdfb", accent: "#b3202f" } },
  { id: "g", label: "ダーク", desc: "目に優しい暗い配色。", swatch: { header: "#090e19", bg: "#1c273c", card: "#111827", accent: "#2f6bd6" } },
  { id: "n", label: "夜の森", desc: "月明かりの森の暗い配色。ほのかな蛍の光。", swatch: { header: "#0a120e", bg: "#16211c", card: "#0f1814", accent: "#2f7a4a" } },
  { id: "p", label: "モノクロ（ダーク）", desc: "色を抑えた黒基調。いちばん素っ気ない暗い配色。", swatch: { header: "#0a0a0a", bg: "#171717", card: "#0f0f0f", accent: "#525252" } },
  { id: "q", label: "葡萄", desc: "深い紫の夜の暗い配色。藤色のタイトル。", swatch: { header: "#120c1a", bg: "#1c1626", card: "#140f1c", accent: "#6b46c1" } },
  { id: "r", label: "焙煎", desc: "青い光を抑えた、暖色の暗い配色。夜の画面向け。", swatch: { header: "#120d0a", bg: "#211a15", card: "#17120e", accent: "#9a5a1e" } },
  { id: "s", label: "深海", desc: "青緑の深い海の暗い配色。ヘッダーに淡い泡。", swatch: { header: "#071116", bg: "#0f1e24", card: "#0a161b", accent: "#0e7490" } },
];

const IDS = THEMES.map((t) => t.id);
// 廃止した ID の読み替え。
const ALIASES = { a: "standard", c: "h" };

/** 正しいテーマ ID にする（廃止 ID は読み替え、未知の値は「標準」）。 */
export function normalizeTheme(value) {
  const id = typeof value === "string" && Object.hasOwn(ALIASES, value) ? ALIASES[value] : value;
  return IDS.includes(id) ? id : DEFAULT_THEME;
}

/** この端末に覚えているテーマ。無い・読めないなら「標準」。 */
export function readStoredTheme(storage = globalThis.localStorage) {
  try {
    return normalizeTheme(storage?.getItem(THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

/** テーマを <html data-theme> へ反映し、この端末に覚える（覚えられなくても見た目は変える）。適用した ID を返す。 */
export function applyTheme(value, { root = globalThis.document?.documentElement, storage = globalThis.localStorage } = {}) {
  const id = normalizeTheme(value);
  root?.setAttribute("data-theme", id);
  try {
    storage?.setItem(THEME_STORAGE_KEY, id);
  } catch {
    // 保存できなくても今回の表示には反映済み
  }
  return id;
}
