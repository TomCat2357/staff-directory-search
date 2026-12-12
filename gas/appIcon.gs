/**
 * appIcon.gs
 * アイコン（スクリプトプロパティ ADB_ICON_URL）の整形。
 * プロパティには、画像の URL のほか、Google ドライブのファイル ID・共有 URL をそのまま書ける。
 */

var ADB_ICON_EXT_RE = /#(\.(?:png|ico|jpe?g|gif))$/i;

/**
 * プロパティの値 → 整形した https:// の URL（前後の空白は除く）。使えなければ ""。
 *   ドライブのファイル ID / drive.google.com・docs.google.com の URL（/file/d/<ID> または ?id=<ID>）
 *     → https://lh3.googleusercontent.com/d/<ID>#<拡張子>（既定 .png）。lh3 は元の画像をそのまま返す（透過 PNG の四隅も透過のまま）。
 *   末尾が画像の拡張子 / '#.<拡張子>' ならそのまま、'#' が無ければ '#.png' を足す、'#' はあるが拡張子でなければ ""。
 * 冪等（整形済みの値を通しても変わらない）。末尾の '#.<拡張子>' は、タブのアイコンの候補（AdbFaviconCandidates_）を作るための目印。
 */
function AdbParseIconUrl_(raw) {
  var s = String(raw == null ? "" : raw).replace(/^\s+|\s+$/g, "");
  if (!s) return "";
  var extM = ADB_ICON_EXT_RE.exec(s);
  var ext = extM ? extM[1].toLowerCase() : ".png";
  var body = extM ? s.slice(0, s.length - extM[0].length) : s;
  var drive = function(id) { return "https://lh3.googleusercontent.com/d/" + id + "#" + ext; };
  if (/^[A-Za-z0-9_-]{20,200}$/.test(body)) return drive(body);
  if (!/^https:\/\//i.test(s)) return "";
  // 文字列リテラル・HTML 属性に入れても壊れない文字だけ許可（空白・引用符・バックスラッシュ・<> などは不可）
  if (!/^[\x21\x23-\x26\x28-\x3b\x3d\x3f-\x5b\x5d-\x7e]+$/.test(s) || s.length > 2000) return "";
  var m = /^https:\/\/([^\/?#]+)([^?#]*)(?:\?([^#]*))?(?:#.*)?$/i.exec(body);
  if (!m) return "";
  var host = m[1].toLowerCase();
  if (host === "drive.google.com" || host === "docs.google.com") {
    var d = /\/file\/d\/([A-Za-z0-9_-]{20,200})(?:[\/?#]|$)/.exec(m[2]) || /(?:^|&)id=([A-Za-z0-9_-]{20,200})(?:&|$)/.exec(m[3] || "");
    return d ? drive(d[1]) : "";
  }
  if (extM) return body + "#" + ext;
  if (/\.(png|ico|jpe?g|gif)$/i.test(s)) return s;
  if (s.indexOf("#") !== -1) return "";
  return s + "#.png";
}

/**
 * setFaviconUrl に順に試す URL の候補（重複・空は除く）。GAS は URL 末尾の拡張子（png / ico / jpg / gif）を検査し、'#' 以降は無視するため、
 * 拡張子をクエリ文字列の末尾（'&.png' / '?.png'）に置いた形を先に試し、最後に元の URL。
 *   lh3.googleusercontent.com/d/<ID>[#.<拡張子>] → drive.google.com/uc?export=view&id=<ID>&.<拡張子>、lh3…/d/<ID>?.<拡張子>、元の URL の順。
 *   それ以外: '#.<拡張子>' 付き → 本体が画像の拡張子で終わるなら [本体, 元]、でなければ [本体 + ('?' があれば '&' / なければ '?') + 拡張子, 元]。'#' なしなら [元]。
 */
function AdbFaviconCandidates_(url) {
  var u = String(url == null ? "" : url);
  var out = [];
  var add = function(c) { if (c && out.indexOf(c) === -1) out.push(c); };
  var lh = /^https:\/\/lh3\.googleusercontent\.com\/d\/([A-Za-z0-9_-]+)(?:#(\.(?:png|ico|jpe?g|gif)))?$/i.exec(u);
  if (lh) {
    var ext = lh[2] ? lh[2].toLowerCase() : ".png";
    add("https://drive.google.com/uc?export=view&id=" + lh[1] + "&" + ext);
    add("https://lh3.googleusercontent.com/d/" + lh[1] + "?" + ext);
    add(u);
    return out;
  }
  var fm = ADB_ICON_EXT_RE.exec(u);
  if (fm) {
    var body = u.slice(0, u.length - fm[0].length);
    add(/\.(png|ico|jpe?g|gif)$/i.test(body) ? body : body + (body.indexOf("?") !== -1 ? "&" : "?") + fm[1].toLowerCase());
    add(u);
    return out;
  }
  add(u);
  return out;
}

/** タブのアイコンを設定する。候補を順に試し、通ったものを使う。全部失敗しても例外にしない（画面は出す）。 */
function AdbApplyFavicon_(out, iconUrl) {
  if (!iconUrl) return;
  var candidates;
  try { candidates = AdbFaviconCandidates_(iconUrl); } catch (err) { candidates = [iconUrl]; }
  for (var i = 0; i < candidates.length; i++) {
    try {
      out.setFaviconUrl(candidates[i]);
      return;
    } catch (err2) { /* 次の候補を試す */ }
  }
  try { console.warn("[appIcon] タブのアイコンを設定できませんでした（試した URL: " + candidates.join(" , ") + "）"); } catch (err3) { /* ignore */ }
}
