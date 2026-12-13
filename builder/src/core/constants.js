// アプリ全体の共通定数。core/ 配下の唯一の真実源として、state 層・features 層の双方から参照される。

// 以前の版が端末に作った IndexedDB の名前。起動時の掃除（app/legacyCleanup.js）でだけ使う。
export const DB_NAME = "AddressDB";

// お気に入り検索の登録上限。埋まっているときは自動削除せず、登録を断る。
export const MAX_FAVORITE_SEARCHES = 10;

// 定期更新の実行時刻（0〜23 時、Asia/Tokyo）の既定。名簿シートの「自動更新」に時刻が無いときに使う。
// 指定スプレッドシートのスクリプト（sheet/Code.gs の ADB_PUBLISH_DEFAULT_HOUR）と同じ値。
export const DEFAULT_ADMIN_SCHEDULE_HOUR = 3;

// 検索結果の1ページ表示件数の選択肢（設定画面のプルダウン。既定50件）の既定値。
// サーバーが返す結果が最大 50 件なので、上限もそれに合わせる。
// どちらもスクリプトプロパティ（ADB_PAGE_SIZE_OPTIONS・ADB_DEFAULT_PAGE_SIZE）で上書きでき、画面は core/limits.js の getLimits() を使う。
export const PAGE_SIZE_OPTIONS = [10, 15, 20, 50];

export const DEFAULT_PAGE_SIZE = 50;
