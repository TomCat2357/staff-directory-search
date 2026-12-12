// アプリ全体の共通定数。core/ 配下の唯一の真実源として、state 層・features 層の双方から参照される。

// 以前の版が端末に作った IndexedDB の名前。起動時の掃除（app/legacyCleanup.js）でだけ使う。
export const DB_NAME = "AddressDB";

// お気に入り検索の登録上限。埋まっているときは自動削除せず、登録を断る。
export const MAX_FAVORITE_SEARCHES = 10;

// 定期更新の実行時刻（0〜23 時、Asia/Tokyo）の既定。名簿シートの「自動更新」に時刻が無いときに使う。
// 指定スプレッドシートのスクリプト（sheet/Code.gs の ADB_PUBLISH_DEFAULT_HOUR）と同じ値。
export const DEFAULT_ADMIN_SCHEDULE_HOUR = 3;

// 検索結果の1ページ表示件数。設定画面で 1〜100 の整数を自由入力（既定50件）。
// サーバーが返す結果が最大 100 件なので、上限もそれに合わせる。
export const MIN_PAGE_SIZE = 1;
export const MAX_PAGE_SIZE = 100;

export const DEFAULT_PAGE_SIZE = 50;
