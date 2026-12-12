/**
 * constants.gs
 * addressDB 全体で使う定数
 */

var ADB_TZ = "Asia/Tokyo";
// "1-1" → 日付 / "007" → 数値 等の自動変換を止めるためのセル書式（プレーンテキスト）
var ADB_SHEETS_TEXT_FORMAT = "@";
// アイコンを置くスクリプトプロパティの名前（画像の URL のほか、Google ドライブのファイル ID・共有 URL も書ける。appIcon.gs が整形する）。doGet がブラウザのタブのアイコン（setFaviconUrl）に設定し、
// 画面左上（タイトルの横）にも出せるよう window.__ADB_ICON_URL__ としてページへ渡す。
// 空・未設定ならアイコンは設定しない（GAS 既定のアイコンのまま）。
// ※ ウェブアプリのアイコンは appsscript.json では指定できない（マニフェストのアイコン指定はアドオン用の logoUrl だけ）。
var ADB_PROP_ICON_URL = "ADB_ICON_URL";
var ADB_DEFAULT_SHEET_NAME = "職員情報";
var ADB_EXPORT_HEADER_BG = "#1a73e8";
var ADB_EXPORT_HEADER_FONT = "#ffffff";
