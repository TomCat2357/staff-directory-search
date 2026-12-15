/**
 * Code.gs
 * ウェブアプリのエントリポイント（doGet）。
 * RPC関数（adbSearchStaff など）は
 * それぞれ sharedSheet.gs などでグローバル関数として定義済みで、
 * google.script.run から直接呼び出せる（ディスパッチテーブル不要）。
 */

/**
 * <script> の中に差し込む JSON。< > & と U+2028 / U+2029 を \uXXXX にして、
 * 値に </script> などが入っても HTML が壊れず、スクリプト注入にならないようにする。
 * 差し込む値はすべてこれを通す。
 */
function adbJsonForScript_(value) {
  var json = JSON.stringify(value);
  if (json === undefined) json = "null";
  return json.replace(/[<>&\u2028\u2029]/g, function (c) {
    return "\\u" + ("0000" + c.charCodeAt(0).toString(16)).slice(-4);
  });
}

/** 以前の版の「最後の検索語」（UserProperties）。今は保存せず、起動時に残っていれば消す。 */
var ADB_LEGACY_LAST_QUERY_PROPERTY = "addressDB.lastQuery.v1";

function adbInjectScript_(name, value) {
  return "<script>window." + name + "=" + adbJsonForScript_(value) + ";</script>";
}

/**
 * 普段の起動ではブラウザ→サーバーの往復を 0 回にするため、利用者 ID・お気に入り・起動情報・お知らせをページと一緒に渡す。
 * プロパティの読み出しは、ユーザープロパティ getProperties() 1 回・スクリプトプロパティ getProperties() 1 回だけ。
 * 指定スプレッドシートの更新日時とお知らせは、キャッシュが切れているとき（数分に 1 回）だけスプレッドシートを開いて読む。
 * どれも失敗しても doGet は止めない（null ならクライアントが RPC で取り直す）。
 */
function doGet(e) {
  AdbOpenedSpreadsheets_ = {}; // 起動情報とお知らせで指定スプレッドシートを 2 回開かない（sharedSheet.gs）
  try {
    return adbDoGet_(e);
  } finally {
    AdbOpenedSpreadsheets_ = null;
  }
}

function adbDoGet_(e) {
  var userProps = null;
  var scriptProps = null;
  try { userProps = PropertiesService.getUserProperties().getProperties() || {}; } catch (err) { userProps = null; }
  try { scriptProps = PropertiesService.getScriptProperties().getProperties() || {}; } catch (err) { scriptProps = null; }
  // スクリプトプロパティのキーが無い項目だけ、既定値（シートの参照は "none"、リセットキーは "{}"）で作る（propDefaults.gs）。
  AdbEnsureScriptPropDefaults_(scriptProps);
  // 利用者 ID（UserProperties の乱数。メールアドレスは取得しない）。
  var userId = userProps ? adbUserIdFromRawOrNull_(userProps[ADB_USER_ID_PROPERTY]) : null;
  var favorites = userProps ? adbFavoritesFromRawOrNull_(userId, userProps[ADB_FAVORITES_PROPERTY]) : null;
  // 起動情報（指定スプレッドシートの有無と更新日時）。URL は渡さない。更新日時は名簿シートの 1 行目の値で、
  // スクリプトキャッシュにあればスプレッドシートを開かない（sharedSheet.gs）。このアプリに管理者の機能は無い。
  var boot = scriptProps ? AdbBootInfoFromPropsOrNull_(scriptProps) : null;
  // アイコン（スクリプトプロパティ ADB_ICON_URL。画像の URL・ドライブのファイル ID・共有 URL。appIcon.gs が整形する）。
  // タブのアイコンにし、画面左上にも出せるようページへ渡す（未設定・使えない値なら ""）。
  var iconUrl = "";
  try { iconUrl = scriptProps && !AdbPropIsNone_(scriptProps[ADB_PROP_ICON_URL]) ? AdbParseIconUrl_(scriptProps[ADB_PROP_ICON_URL]) : ""; } catch (err) { iconUrl = ""; }

  // 以前の版が保存した「最後の検索語」は使わないので、残っていれば消す（残っている利用者の初回だけ書き込みが起きる）。
  if (userProps && Object.prototype.hasOwnProperty.call(userProps, ADB_LEGACY_LAST_QUERY_PROPERTY)) {
    try { PropertiesService.getUserProperties().deleteProperty(ADB_LEGACY_LAST_QUERY_PROPERTY); } catch (err) { /* 消せなくても画面は出す */ }
  }

  var out = HtmlService.createHtmlOutputFromFile("Index");
  out.append(adbInjectScript_("__ADB_BOOT__", boot));
  out.append(adbInjectScript_("__ADB_USER_ID__", userId));
  out.append(adbInjectScript_("__ADB_FAVORITES__", favorites));
  out.append(adbInjectScript_("__ADB_ICON_URL__", iconUrl));
  // 1 回の検索の人数・表示件数の選択肢・検索の遅延（limits.gs。既定値をスクリプトプロパティで上書きできる）。読めなければ既定値。
  out.append(adbInjectScript_("__ADB_LIMITS__", AdbClientLimits_(AdbLimitsFromProps_(scriptProps))));
  // 起動時のお知らせ（指定スプレッドシートの「お知らせ」シート。notice.gs）。掲載期間外・この利用者が「今後表示しない」にしたものは null。
  out.append(adbInjectScript_("__ADB_NOTICE__", scriptProps && userProps ? AdbNoticeFromPropsOrNull_(scriptProps, userProps[ADB_NOTICE_DISMISSED_PROPERTY]) : null));
  AdbApplyFavicon_(out, iconUrl); // 設定できなくても画面は出す
  return out.setTitle("職員情報検索").setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
