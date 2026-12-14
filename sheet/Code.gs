/**
 * 名簿管理（指定スプレッドシートに貼り付けるスクリプト）
 *
 * 職員情報検索（ウェブアプリ）の「管理者の仕事」をすべてここで行う。ウェブアプリ側には管理者機能が無い。
 *   - ディレクトリ（Admin SDK）→ このスプレッドシートの名簿シートへの書き出し（手動「今すぐ更新」と定期更新）
 *   - 定期更新の頻度・実行時刻、結果の通知先メールアドレスと通知のタイミング、名簿シート名の設定
 *
 * 使い方（詳しくはリポジトリの README）:
 *   1. このスプレッドシートで「拡張機能」→「Apps Script」を開き、このファイルの中身を コード.gs に貼り付ける。
 *   2. 「プロジェクトの設定」→「appsscript.json マニフェスト ファイルをエディタで表示する」をオンにして、
 *      appsscript.json を sheet/appsscript.json の中身で置き換える。
 *   3. スプレッドシートを再読み込みすると、メニュー「名簿管理」が出る。
 *
 *   - 起動時のお知らせ（シート「お知らせ」。ウェブアプリが起動時に利用者へ 1 回出す。gas/notice.gs が読む）
 *
 * 管理者 = このスプレッドシートを編集できる人（メニューは編集者にしか出ない。追加・削除はスプレッドシートの共有設定で行う）。
 * 設定はこのスクリプトのスクリプトプロパティに持つ（編集者全員で共用）。
 *
 * 名簿シートの形式（ウェブアプリの gas/sheetFormat.gs・gas/sharedSheet.gs が読む。変えるときは両方を合わせること）:
 *   1 行目 = A1「取得日時」・B1 書き出しを始めた日時 / C1「更新日時」・D1 書き出しが完了した日時（ISO 8601）
 *            / E1「自動更新」・F1 定期更新の頻度と時刻（none / yearly@3 など）
 *   2 行目 = 見出し、3 行目以降 = データ。全セルを文字列（プレーンテキスト書式）で書く。
 */

var ADB_TZ = "Asia/Tokyo";
var ADB_SHEETS_TEXT_FORMAT = "@";
var ADB_DEFAULT_SHEET_NAME = "職員情報";
var ADB_EXPORT_HEADER_BG = "#1a73e8";
var ADB_EXPORT_HEADER_FONT = "#ffffff";
var ADB_MENU_NAME = "名簿管理";
// 起動時のお知らせのシート（ウェブアプリの gas/notice.gs が読む。名前と A 列の見出しを変えるときは両方を合わせること）。
// 書き出しで「名簿シート以外のシート」を消すときも、このシートは残す。
var ADB_NOTICE_SHEET_NAME = "お知らせ";
var ADB_NOTICE_LABELS = { title: "タイトル", body: "本文", start: "掲載開始", end: "掲載終了" };

// スクリプトプロパティ（このスプレッドシートのスクリプトのもの。ウェブアプリのプロパティとは別）
var ADB_PROP_SHEET_TAB = "ADB_SHARED_SHEET_NAME";     // 名簿シートの名前（空なら「職員情報」）
var ADB_PROP_PUB_SCHEDULE = "ADB_PUBLISH_SCHEDULE";   // none | yearly | twice | monthly
var ADB_PROP_PUB_HOUR = "ADB_PUBLISH_HOUR";           // 実行時刻（0〜23 の整数。無い・不正なら既定）
var ADB_PROP_PUB_OWNER = "ADB_PUBLISH_OWNER";         // 定期更新の実行担当者のメール（小文字）
var ADB_PROP_PUB_LAST_RESULT = "ADB_PUBLISH_LAST_RESULT";
var ADB_PROP_PUB_STATE = "ADB_PUBLISH_STATE";
var ADB_PROP_NOTIFY_EMAILS = "ADB_NOTIFY_EMAILS";     // 結果の通知先（カンマ区切り）
var ADB_PROP_NOTIFY_MODE = "ADB_NOTIFY_MODE";         // 通知のタイミング: always | failure | none（無い・不正なら always）

var ADB_SHEET_TAB_MAX = 100;
var ADB_NOTIFY_MAX = 10;
var ADB_NOTIFY_SUBJECT_PREFIX = "[職員情報検索] ";
var ADB_NOTIFY_FAILED_NOTE = "通知メールを送信できませんでした";
var ADB_NOTIFY_MODE_DEFAULT = "always";
var ADB_NOTIFY_MODE_LABELS = { none: "送らない", always: "更新のたびに送る（成功・失敗とも）", failure: "失敗したときだけ送る" };
var ADB_NOTIFY_MODE_CHOICES = ["none", "always", "failure"]; // メニューの番号（0〜2）

var ADB_PUB_TRIGGER_HANDLER = "adbScheduledPublish";
var ADB_PUB_CONTINUE_HANDLER = "adbPublishContinue";
var ADB_PUB_MONTHS = { none: [], yearly: [4], twice: [4, 10], monthly: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] };
var ADB_PUB_LABELS = { none: "なし", yearly: "毎年4/1", twice: "毎年4/1と10/1", monthly: "毎月1日" };
var ADB_PUB_CHOICES = ["none", "yearly", "twice", "monthly"]; // メニューの番号（0〜3）

// 1 回の実行で書き出しに使う時間（GAS の 6 分制限に当てない）。収まらなければ 1 回限りの続きトリガーで再開する。
var ADB_PUBLISH_BUDGET_MS = 4.5 * 60 * 1000;
var ADB_PUBLISH_STATE_MAX_AGE_MS = 3 * 60 * 60 * 1000;
var ADB_PUBLISH_MAX_STEPS = 60;
var ADB_PUBLISH_LOCK_WAIT_MS = 5000;
var ADB_PUBLISH_SETTINGS_LOCK_WAIT_MS = 10000;
var ADB_PUBLISH_CONTINUE_DELAY_MS = 60 * 1000;
var ADB_PUBLISH_DEFAULT_HOUR = 3;
var ADB_SETTINGS_BUSY_MESSAGE = "書き出しの実行中は設定を変更できません。しばらくしてからやり直してください";

// 名簿シートの形式
var ADB_SHEET_FETCHED_LABEL = "取得日時";
var ADB_SHEET_UPDATED_LABEL = "更新日時";
var ADB_SHEET_SCHEDULE_LABEL = "自動更新";
var ADB_SHEET_DATETIME_FORMAT = "yyyy-MM-dd HH:mm:ss";
var ADB_STAFF_SHEET_COLUMNS = [
  { key: "name", label: "氏名" },
  { key: "family", label: "氏", optional: true },
  { key: "given", label: "名", optional: true },
  { key: "email", label: "mail1" },
  { key: "email2", label: "mail2" },
  { key: "phone", label: "所属電話番号" },
  { key: "department", label: "所属" },
  { key: "title", label: "役職" },
  { key: "emails", label: "全メールアドレス(JSON)", json: true }
];
// 1 行目の列位置（1 始まり）: C1「更新日時」・D1 値 / E1「自動更新」・F1 値
var ADB_SHEET_UPDATED_COL = 3;
var ADB_SHEET_SCHEDULE_COL = 5;

// ---------------------------------------------------------------- 共通

/** code 付きの Error を作る。 */
function AdbError_(code, message) {
  var err = new Error(message);
  err.code = code;
  return err;
}

function AdbScriptProp_(name) {
  var v = PropertiesService.getScriptProperties().getProperty(name);
  return v === null || v === undefined ? "" : String(v);
}
function AdbReadJsonProp_(name) {
  var raw = AdbScriptProp_(name);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}
function AdbWriteJsonProp_(name, obj) {
  PropertiesService.getScriptProperties().setProperty(name, JSON.stringify(obj));
}
function AdbDeleteProp_(name) {
  PropertiesService.getScriptProperties().deleteProperty(name);
}

/** 実行しているアカウントのメール（小文字）。メニューからは操作した人、時間トリガーではトリガーを作った人。取れなければ ""。 */
function AdbCurrentEmail_() {
  var e = "";
  try { e = Session.getEffectiveUser().getEmail() || ""; } catch (err) { e = ""; }
  if (!e) { try { e = Session.getActiveUser().getEmail() || ""; } catch (err2) { e = ""; } }
  return String(e).trim().toLowerCase();
}

/** このスクリプトが紐づくスプレッドシート。 */
function AdbSpreadsheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw AdbError_("NO_SPREADSHEET", "スプレッドシートを開けません（このスクリプトはスプレッドシートに紐づけて使います）");
  return ss;
}

/** 今の日時（yyyy-MM-dd HH:mm:ss、Asia/Tokyo）。 */
function AdbNowText_() {
  return Utilities.formatDate(new Date(), ADB_TZ, ADB_SHEET_DATETIME_FORMAT);
}

/** スクリプトロックを取って fn を実行する（必ず手放す）。waitMs 以内に取れなければ PUBLISH_BUSY（busyMessage）。 */
function AdbWithScriptLock_(waitMs, busyMessage, fn) {
  var lock = LockService.getScriptLock();
  var got = false;
  try { got = lock.tryLock(waitMs); } catch (e) { got = false; }
  if (!got) throw AdbError_("PUBLISH_BUSY", busyMessage);
  try {
    return fn();
  } finally {
    try { lock.releaseLock(); } catch (e2) { /* ignore */ }
  }
}

/** 設定の保存用。書き出し中は PUBLISH_BUSY。 */
function AdbWithSettingsLock_(fn) {
  return AdbWithScriptLock_(ADB_PUBLISH_SETTINGS_LOCK_WAIT_MS, ADB_SETTINGS_BUSY_MESSAGE, fn);
}

function AdbErrorSummary_(err) {
  var msg = (err && err.message) ? err.message : String(err);
  return msg.length > 300 ? msg.substring(0, 300) + "…" : msg;
}

// ---------------------------------------------------------------- 設定の読み出し

/** 名簿シートの名前（空なら「職員情報」）。 */
function AdbSharedSheetTabName_() {
  return AdbScriptProp_(ADB_PROP_SHEET_TAB).trim() || ADB_DEFAULT_SHEET_NAME;
}
function AdbTmpSheetName_(name) { return name + "_tmp"; }
function AdbOldSheetName_(name) { return name + "_old"; }

/** 定期更新の実行担当者のメール（小文字）。無ければ ""。 */
function AdbPubOwner_() {
  return AdbScriptProp_(ADB_PROP_PUB_OWNER).trim().toLowerCase();
}

function AdbPubSchedule_() {
  var v = AdbScriptProp_(ADB_PROP_PUB_SCHEDULE);
  return ADB_PUB_MONTHS.hasOwnProperty(v) ? v : "none";
}

/** 実行時刻として正しい値（0〜23 の整数。数値型のみ）ならその数、そうでなければ null。 */
function AdbParseHour_(v) {
  return (typeof v === "number" && isFinite(v) && Math.floor(v) === v && v >= 0 && v <= 23) ? v : null;
}

/** 保存済みの実行時刻。無い・不正なら既定（3 時）。 */
function AdbPubHour_() {
  var raw = AdbScriptProp_(ADB_PROP_PUB_HOUR);
  var h = /^\d{1,2}$/.test(raw) ? AdbParseHour_(Number(raw)) : null;
  return h === null ? ADB_PUBLISH_DEFAULT_HOUR : h;
}

/** 名簿シートの 1 行目に書く「自動更新」の値（ウェブアプリが設定画面に表示する）。none / yearly@3 など。 */
function AdbScheduleCellText_() {
  var s = AdbPubSchedule_();
  return s === "none" ? "none" : s + "@" + AdbPubHour_();
}

function AdbRecordPublishResult_(result) {
  AdbWriteJsonProp_(ADB_PROP_PUB_LAST_RESULT, result);
}

// ---------------------------------------------------------------- ディレクトリ → 職員行
// ディレクトリ（Admin SDK）を読むのはこのスクリプトだけ（ウェブアプリは名簿シートを読むだけで、ディレクトリには触れない）。

var ADB_STAFF_USER_FIELDS =
  "id,primaryEmail,name(fullName,familyName,givenName)," +
  "emails(address,primary)," +
  "organizations(department,title,primary)," +
  "phones(value,type,primary)," +
  "orgUnitPath";
var ADB_STAFF_FIELDS_MASK = "nextPageToken,users(" + ADB_STAFF_USER_FIELDS + ")";

/** 利用者（USER_ACCESSING）のメールアドレスのドメイン。Users.list の domain 指定に使う。 */
function AdbActiveDomain_() {
  var activeEmail = Session.getActiveUser().getEmail() || "";
  if (!activeEmail) {
    // 時間トリガー実行時は ActiveUser が空になりうるので、実行アカウントで代用する。
    try { activeEmail = Session.getEffectiveUser().getEmail() || ""; } catch (e) { activeEmail = ""; }
  }
  return activeEmail.substring(activeEmail.indexOf('@') + 1);
}

/**
 * AdminDirectory.Users.list を1ページ分だけ呼び出し、軽量な職員行の配列へ変換します。
 * @param {string} pageToken 次ページ取得用トークン（先頭ページは "" または null）。
 * @return {Object} { rows: Array, nextPageToken: string }
 */
function AdbFetchStaffPage_(pageToken) {
  var response = AdminDirectory.Users.list({
    domain: AdbActiveDomain_(),
    maxResults: 500,
    pageToken: pageToken || null,
    // カスタムスキーマは使わないため basic で十分（full だと未使用フィールドまで返り重い）。
    projection: "basic",
    viewType: "domain_public",
    orderBy: "email",
    // 実際に使うフィールドだけを取得（レスポンス最小化＝高速化の主因）。
    fields: ADB_STAFF_FIELDS_MASK
  });
  var users = response.users || [];
  var rows = [];
  for (var i = 0; i < users.length; i++) {
    var row = AdbConvertUserToStaffRow_(users[i]);
    if (row) rows.push(row);
  }

  return { rows: rows, nextPageToken: response.nextPageToken || "" };
}

/**
 * AdminDirectory の User オブジェクトを、検索画面用の軽量な職員行オブジェクトへ変換します。
 * @param {Object} adminUser Admin SDK の User オブジェクト。
 * @return {Object|null} { name, email, email2, department, title, phone, emails } または変換不能なら null。
 */
function AdbConvertUserToStaffRow_(adminUser) {
  var person = convertAdminUserToPerson(adminUser);
  if (!person) return null;

  var name = (person.names && person.names[0] && person.names[0].displayName) || "[氏名なし]";
  var nameParts = (adminUser && adminUser.name) || {};
  var family = String(nameParts.familyName || "").trim();
  var given = String(nameParts.givenName || "").trim();
  var emailInfo = getEmailInfo(person.emailAddresses);
  var email = emailInfo.primary || "[メールなし]";
  var title = getTitle(person.organizations);
  var department = person.orgUnitPath
    ?
    (person.orgUnitPath.charAt(0) === '/' ? person.orgUnitPath.substring(1) : person.orgUnitPath)
    : getDepartment(person.organizations);
  var phone = getPhoneNumber(person.phoneNumbers);

  // ★ローマ字氏名アドレス（例 saki.nakanishi@…）を取得、無ければ空文字にする
  var email2 = AdbPickRomajiEmail_(emailInfo.allArray, email);

  return {
    name: name,
    family: family,
    given: given,
    email: email,
    email2: email2, // ★ローマ字氏名アドレス（3列目用）
    department: department,
    title: title,
    phone: phone,
    emails: emailInfo.allArray
  };
}

// 名簿に載せる人の絞り込み（主メールアドレスに対する正規表現。大文字小文字は区別しない）。
// スクリプトプロパティ ADB_ROSTER_EMAIL_FILTER で上書きできる。未設定・空・不正な正規表現は既定。
// "*"（全角の ＊ も可）にすると絞り込まない（主メールアドレスのある全員）。ウェブアプリ側（gas/searchEngine.gs）にも同じ設定がある。
var ADB_ROSTER_EMAIL_FILTER_DEFAULT = "^[st]";
var ADB_PROP_ROSTER_EMAIL_FILTER = "ADB_ROSTER_EMAIL_FILTER";
var ADB_ROSTER_EMAIL_FILTER_ALL = "*";

/** プロパティの値から、使う絞り込み（正規表現の文字列。"*" = 絞り込まない）を決める。 */
function AdbRosterEmailFilterResolve_(raw) {
  var s = raw === null || raw === undefined ? "" : String(raw).trim();
  if (!s) return ADB_ROSTER_EMAIL_FILTER_DEFAULT;
  if (s === "*" || s === "＊") return ADB_ROSTER_EMAIL_FILTER_ALL;
  try { new RegExp(s, "i"); } catch (e) { return ADB_ROSTER_EMAIL_FILTER_DEFAULT; }
  return s;
}

/** 絞り込みの判定関数。主メールアドレスが空の人は載せない。 */
function AdbRosterEmailMatcher_(filter) {
  var re = filter === ADB_ROSTER_EMAIL_FILTER_ALL ? null : new RegExp(filter, "i");
  return function(email) {
    var e = String(email === null || email === undefined ? "" : email).trim();
    return e !== "" && (!re || re.test(e));
  };
}

/**
 * 組織情報の配列から、優先度（メイン所属など）を考慮して「部署名」を取得します。
 * @param {Array} organizations 組織情報の配列。
 * @return {string} 部署名。見つからない場合は "[所属なし]" または "[所属不明]"。
 */
function getDepartment(organizations) {
  if (!organizations || organizations.length === 0) {
    return "[所属なし]";
  }
  const primaryOrg = organizations.find(org => org.current === true || org.primary === true);
  if (primaryOrg && primaryOrg.department) {
    return primaryOrg.department;
  }
  if (organizations[0] && organizations[0].department) {
    return organizations[0].department;
  }
  return "[所属不明]";
}

/**
 * 電話番号の配列から、優先度（メイン/仕事用）を考慮して「電話番号」を取得します。
 * @param {Array} phoneNumbers 電話番号情報の配列。
 * @return {string} 電話番号。見つからない場合は "[電話番号なし]"。
 */
function getPhoneNumber(phoneNumbers) {
  if (!phoneNumbers || phoneNumbers.length === 0) {
    return "[電話番号なし]";
  }
  const primaryPhone = phoneNumbers.find(p => (p.metadata && p.metadata.primary) || p.type === 'work');
  if (primaryPhone && primaryPhone.value) {
    return primaryPhone.value;
  }
  if (phoneNumbers[0] && phoneNumbers[0].value) {
    return phoneNumbers[0].value;
  }
  return "[電話番号なし]";
}

/**
 * 組織情報の配列から、優先度（メイン所属など）を考慮して「役職名」を取得します。
 * @param {Array} organizations 組織情報の配列。
 * @return {string} 役職名。見つからない場合は空文字。
 */
function getTitle(organizations) {
  if (!organizations || organizations.length === 0) {
    return "";
  }
  const primaryOrg = organizations.find(org => org.current === true || org.primary === true);
  if (primaryOrg && primaryOrg.title) {
    return primaryOrg.title;
  }
  if (organizations[0] && organizations[0].title) {
    return organizations[0].title;
  }
  return "";
}


/**
 * メールアドレスの配列から「メインのメールアドレス」を特定し、
 * さらに「重複排除された全メールアドレスの配列」を作成します。
 * @param {Array} emailAddresses メールアドレス情報の配列。
 * @return {Object} メインメール(primary)と全メール配列(allArray)を含むオブジェクト。
 */
function getEmailInfo(emailAddresses) {
  if (!emailAddresses || emailAddresses.length === 0) {
    return { primary: null, allDisplay: "[メールなし]", allArray: [] };
  }
  let primaryEmail = null;
  const primary = emailAddresses.find(e => (e.metadata && e.metadata.primary && e.value) || (e.primary === true && e.address));

  if (primary) {
    primaryEmail = primary.value || primary.address;
  } else if (emailAddresses[0]) {
    primaryEmail = emailAddresses[0].value || emailAddresses[0].address;
  }

  const emailSet = new Set();
  if (primaryEmail) {
    emailSet.add(primaryEmail);
  }
  emailAddresses.forEach(email => {
    const emailValue = email.value || email.address;
    if (emailValue) {
      emailSet.add(emailValue);
    }
  });

  const allEmailsArray = Array.from(emailSet);
  const allEmailsDisplayString = allEmailsArray.join('\n');

  return {
    primary: primaryEmail,
    allDisplay: allEmailsDisplayString,
    allArray: allEmailsArray
  };
}

/**
 * Admin SDK (AdminDirectory API) から取得した User オブジェクトを、
 * People API の Person オブジェクトと互換性のある形式に変換します。
 * @param {Object} adminUser Admin SDK の User オブジェクト。
 * @return {Object} People API 互換の Person オブジェクト。
 */
function convertAdminUserToPerson(adminUser) {
  if (!adminUser) return null;

  const person = {};

  // 氏名は「姓＋全角スペース＋名」で1フィールドにする。姓名のどちらかが無ければ fullName、それも無ければメールで代用。
  var nm = adminUser.name || {};
  var family = (nm.familyName || '').trim();
  var given = (nm.givenName || '').trim();
  var displayName = (family && given) ? (family + '　' + given) : (family || given || nm.fullName || '');
  if (displayName) {
    person.names = [{ displayName: displayName, metadata: { primary: true } }];
  } else {
    person.names = [{ displayName: adminUser.primaryEmail || '[氏名なし]', metadata: { primary: true } }];
  }

  person.emailAddresses = [];
  if (adminUser.primaryEmail) {
    person.emailAddresses.push({ address: adminUser.primaryEmail, primary: true });
  }
  // ★ viewType: domain_public では aliases / nonEditableAliases が常に空で返るため取得対象にしない。
  //   ユーザープロフィールの「メールアドレス（複数）」欄（例: ローマ字氏名アドレス）は
  //   adminUser.emails に入って返ってくる（primary:true の要素は primaryEmail と重複するが
  //   getEmailInfo 側で重複排除される）。
  if (adminUser.emails) {
    adminUser.emails.forEach(e => {
      if (e && e.address) person.emailAddresses.push({ address: e.address, primary: !!e.primary });
    });
  }

  person.phoneNumbers = adminUser.phones || [];
  person.organizations = adminUser.organizations || [];
  person.resourceName = adminUser.id;
  person.orgUnitPath = adminUser.orgUnitPath || null;

  return person;
}

/**
 * メール配列から「2つ目のメールアドレス」（例: saki.nakanishi@… のようなローマ字氏名アドレス）
 * を1件返す。プライマリと同一のものは除外し、該当が無ければ ""。
 * @param {Array<string>} emails 重複排除済みメール配列（getEmailInfo().allArray 等）。
 * @param {string} primaryEmail プライマリメール（除外用）。
 * @return {string} 2つ目のメールアドレス、無ければ ""。
 */
function AdbPickRomajiEmail_(emails, primaryEmail) {
  if (!emails || !emails.length) return "";
  var primaryLower = (primaryEmail || "").toLowerCase();
  for (var i = 0; i < emails.length; i++) {
    var e = emails[i];
    if (!e) continue;
    if (String(e).toLowerCase() !== primaryLower) {
      return e;
    }
  }
  return "";
}

// ---------------------------------------------------------------- 名簿シートの形式（書く側）

/** 数式の先頭文字（= + - @ タブ CR）で始まる値には先頭に ' を足す（ウェブアプリが読み戻すときに 1 つ外す）。 */
function AdbEscapeSheetCell_(s) {
  s = String(s === null || s === undefined ? "" : s);
  return /^'*[=+\-@\t\r]/.test(s) ? "'" + s : s;
}

/** 1 行目（取得日時・更新日時・自動更新）と 2 行目（見出し）。列数 = 職員列数。更新日時は書き出しの完了時に入れる。 */
function AdbSheetHeaderRows_(fetchedDate) {
  var head = [];
  var top = [];
  for (var i = 0; i < ADB_STAFF_SHEET_COLUMNS.length; i++) {
    head.push(ADB_STAFF_SHEET_COLUMNS[i].label);
    top.push("");
  }
  top[0] = ADB_SHEET_FETCHED_LABEL;
  top[1] = fetchedDate;
  top[ADB_SHEET_UPDATED_COL - 1] = ADB_SHEET_UPDATED_LABEL;
  top[ADB_SHEET_SCHEDULE_COL - 1] = ADB_SHEET_SCHEDULE_LABEL;
  top[ADB_SHEET_SCHEDULE_COL] = AdbScheduleCellText_();
  return [top, head];
}

function AdbStaffRowToCells_(row) {
  var cells = [];
  for (var i = 0; i < ADB_STAFF_SHEET_COLUMNS.length; i++) {
    var col = ADB_STAFF_SHEET_COLUMNS[i];
    var v = row ? row[col.key] : "";
    if (col.json) {
      var arr = Array.isArray(v) ? v : [];
      v = JSON.stringify(arr.map(function(x) { return String(x); }));
    }
    cells.push(AdbEscapeSheetCell_(v));
  }
  return cells;
}

function AdbStaffRowsToGrid_(rows) {
  var grid = [];
  for (var i = 0; i < rows.length; i++) grid.push(AdbStaffRowToCells_(rows[i]));
  return grid;
}

/** シートの 1 行目の「ラベル・値」の 2 セル（col = ラベルの列）を書く。 */
function AdbWriteTopPair_(sheet, col, label, value) {
  sheet.getRange(1, col, 1, 2).setNumberFormat(ADB_SHEETS_TEXT_FORMAT).setValues([[label, value]]);
}

/** 今ある名簿シートの「自動更新」の表示を今の設定に合わせる（名簿シートがまだ無ければ何もしない。失敗しても設定の保存は成功扱い）。 */
function AdbSyncScheduleCell_() {
  try {
    var sheet = AdbSpreadsheet_().getSheetByName(AdbSharedSheetTabName_());
    if (sheet && sheet.getLastRow() >= 2) AdbWriteTopPair_(sheet, ADB_SHEET_SCHEDULE_COL, ADB_SHEET_SCHEDULE_LABEL, AdbScheduleCellText_());
  } catch (e) {
    Logger.log("schedule cell sync failed: " + e);
  }
}

// ---------------------------------------------------------------- トリガー

/** 呼び出したアカウント自身のトリガーのうち、handlers に挙げた関数のものを削除する（他人のトリガーは見えず消せない）。 */
function AdbDeleteMyTriggers_(handlers) {
  var list = ScriptApp.getProjectTriggers();
  for (var i = 0; i < list.length; i++) {
    if (handlers.indexOf(list[i].getHandlerFunction()) >= 0) {
      try { ScriptApp.deleteTrigger(list[i]); } catch (e) { Logger.log("deleteTrigger failed: " + e); }
    }
  }
}

function AdbHasMyTrigger_() {
  var list = ScriptApp.getProjectTriggers();
  for (var i = 0; i < list.length; i++) {
    if (list[i].getHandlerFunction() === ADB_PUB_TRIGGER_HANDLER) return true;
  }
  return false;
}

/** 毎月 1 日の指定時刻（Asia/Tokyo）に起動する自分のトリガーを作り直す。 */
function AdbInstallMyTrigger_(hour) {
  AdbDeleteMyTriggers_([ADB_PUB_TRIGGER_HANDLER]);
  ScriptApp.newTrigger(ADB_PUB_TRIGGER_HANDLER).timeBased().onMonthDay(1).atHour(hour).inTimezone(ADB_TZ).create();
}

function AdbScheduleContinuation_() {
  AdbDeleteMyTriggers_([ADB_PUB_CONTINUE_HANDLER]);
  ScriptApp.newTrigger(ADB_PUB_CONTINUE_HANDLER).timeBased().after(ADB_PUBLISH_CONTINUE_DELAY_MS).create();
}

/**
 * 時間トリガー（毎月 1 日の指定時刻）。実行者が「記録された実行担当者」で、頻度が「なし」でなく、対象の月のときだけ書き出す。
 * 担当者でない人のトリガー（以前の担当者のもの）は何もせず自分を削除する。
 * 失敗時は例外を投げる（GAS 標準の失敗通知メールが担当者に届く。通知先メールはそれとは別に送る）。
 */
function adbScheduledPublish() {
  var me = AdbCurrentEmail_();
  var owner = AdbPubOwner_();
  if (!me || !owner || me !== owner || AdbPubSchedule_() === "none") {
    AdbDeleteMyTriggers_([ADB_PUB_TRIGGER_HANDLER]);
    return;
  }
  var month = Number(Utilities.formatDate(new Date(), ADB_TZ, "M"));
  if (ADB_PUB_MONTHS[AdbPubSchedule_()].indexOf(month) < 0) return;
  AdbRunPublish_({ mode: "start", trigger: "schedule", by: me });
}

/**
 * 1 回限りの続きトリガー（1 回の実行に収まらなかったとき。定期更新・手動更新で共用）。
 * 途中状態を始めた本人のときだけ続きを実行する。
 */
function adbPublishContinue() {
  var me = AdbCurrentEmail_();
  AdbDeleteMyTriggers_([ADB_PUB_CONTINUE_HANDLER]); // 一回限りのトリガーは自動では消えない
  var state = AdbReadJsonProp_(ADB_PROP_PUB_STATE);
  if (!me || !state || String(state.by || "") !== me) return;
  AdbRunPublish_({ mode: "resume", runId: state.runId, trigger: state.trigger === "schedule" ? "schedule" : "manual", by: me, allowMissing: true });
}

/** 書き出しを 1 回ぶん実行し、終わらなければ続きトリガーを作る。 */
function AdbRunPublish_(opts) {
  opts.budgetMs = ADB_PUBLISH_BUDGET_MS;
  var res = AdbPublishStepCore_(opts);
  if (!res.noop && !res.done) AdbScheduleContinuation_(); // 途中では通知しない（完了か失敗が確定したときに 1 通だけ）
  return res;
}

// ---------------------------------------------------------------- 結果の通知メール

var ADB_EMAIL_RE = /^[^\s@,;<>()"'\\]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

/** 通知先の文字列をカンマ・セミコロン・空白・改行で分け、重複を除く（小文字化はしない）。 */
function AdbSplitNotifyEmails_(raw) {
  var parts = String(raw == null ? "" : raw).split(/[,;、；\s]+/), out = [], seen = {};
  for (var i = 0; i < parts.length; i++) {
    var p = parts[i].trim();
    if (!p || seen.hasOwnProperty(p)) continue;
    seen[p] = true;
    out.push(p);
  }
  return out;
}

/** 入力の検証。不正なものが 1 つでもあれば BAD_REQUEST（どれが不正かを含める）。上限は 10 件。 */
function AdbParseNotifyEmails_(raw) {
  var list = AdbSplitNotifyEmails_(raw), bad = [];
  for (var i = 0; i < list.length; i++) if (!ADB_EMAIL_RE.test(list[i])) bad.push(list[i]);
  if (bad.length) throw AdbError_("BAD_REQUEST", "通知先のメールアドレスが正しくありません: " + bad.join(", "));
  if (list.length > ADB_NOTIFY_MAX) throw AdbError_("BAD_REQUEST", "通知先は " + ADB_NOTIFY_MAX + " 件までです（" + list.length + " 件指定されました）");
  return list;
}

/** 保存済みの通知先（スクリプトプロパティを直接編集された不正な値は送信時に無視する）。 */
function AdbNotifyEmails_() {
  return AdbSplitNotifyEmails_(AdbScriptProp_(ADB_PROP_NOTIFY_EMAILS)).filter(function(e) { return ADB_EMAIL_RE.test(e); }).slice(0, ADB_NOTIFY_MAX);
}

/** 保存済みの通知のタイミング（always | failure | none）。無い・不正なら always。 */
function AdbNotifyMode_() {
  var v = AdbScriptProp_(ADB_PROP_NOTIFY_MODE).trim();
  return ADB_NOTIFY_MODE_LABELS.hasOwnProperty(v) ? v : ADB_NOTIFY_MODE_DEFAULT;
}

/** 結果の種類（success | failure）と通知のタイミングから、送るかどうか。 */
function AdbShouldNotify_(kind, mode) {
  if (mode === "none") return false;
  if (mode === "failure") return kind === "failure";
  return true;
}

/** このスプレッドシートの URL（取れなければ ""）。 */
function AdbSpreadsheetUrl_() {
  try { return String(AdbSpreadsheet_().getUrl() || ""); } catch (e) { return ""; }
}

/** メール本文に入れるエラー要約。URL は伏せる。 */
function AdbMailSafeText_(text) {
  return String(text || "").replace(/https?:\/\/\S+/g, "（URL 省略）");
}

function AdbNotifyContent_(info) {
  var now = AdbNowText_();
  var manual = info.trigger === "manual";
  var label = manual ? "手動更新" : "定期更新";
  var lines, subject;
  if (info.kind === "success") {
    subject = "名簿の" + label + "に成功しました";
    lines = ["種別: " + label, "結果: 成功", "実行日時: " + now + "（Asia/Tokyo）", "件数: " + info.count + " 件"];
  } else {
    subject = "名簿の" + label + "に失敗しました";
    lines = ["種別: " + label, "結果: 失敗", "実行日時: " + now + "（Asia/Tokyo）", "エラー: " + AdbMailSafeText_(info.error)];
  }
  lines.push((manual ? "実行した管理者: " : "実行担当者: ") + (info.by || ""));
  var url = AdbSpreadsheetUrl_();
  if (url) lines.push("スプレッドシート: " + url);
  return { subject: ADB_NOTIFY_SUBJECT_PREFIX + subject, body: lines.join("\n") };
}

/** 最終結果の記録に備考を足す（ok・at・count などは変えない）。失敗しても何もしない。 */
function AdbAnnotateLastResult_(note) {
  try {
    var last = AdbReadJsonProp_(ADB_PROP_PUB_LAST_RESULT);
    if (last) { last.note = note; AdbRecordPublishResult_(last); }
  } catch (e) { /* ignore */ }
}

/**
 * 書き出しの最終結果（定期更新・手動更新）を通知先へ 1 通送る。通知先が空のとき・通知のタイミングで送らないときは何もしない。
 * 送信の失敗は書き出しの結果に影響させず、console に残し、最終結果の note に追記するだけ（例外は投げない）。
 * 本文に名簿の中身は入れない（このスプレッドシートの URL は入れる。エラー要約の中の URL は伏せる）。
 * @param {Object} info { kind: "success"|"failure", trigger: "schedule"|"manual", by, count?, error? }
 */
function AdbNotifyPublishResult_(info) {
  try {
    if (!AdbShouldNotify_(info.kind, AdbNotifyMode_())) return;
    var to = AdbNotifyEmails_();
    if (!to.length) return;
    var c = AdbNotifyContent_(info);
    try {
      MailApp.sendEmail({ to: to.join(","), subject: c.subject, body: c.body });
    } catch (e) {
      try { console.error("[publish] 通知メールの送信に失敗しました: " + e); } catch (e2) { /* ignore */ }
      AdbAnnotateLastResult_(ADB_NOTIFY_FAILED_NOTE);
    }
  } catch (e3) { /* ignore */ }
}

// ---------------------------------------------------------------- 書き出し

function AdbPublishBegin_(ss, opts) {
  var name = AdbSharedSheetTabName_();
  var tmpName = AdbTmpSheetName_(name), oldName = AdbOldSheetName_(name);
  var tmp = ss.getSheetByName(tmpName);
  if (tmp) ss.deleteSheet(tmp);
  var prod = ss.getSheetByName(name);
  var old = ss.getSheetByName(oldName);
  if (old) {
    // 入れ替えの途中で止まった跡。本番が無ければ戻し、あれば捨てる。
    if (!prod) old.setName(name); else ss.deleteSheet(old);
  }
  tmp = ss.insertSheet(tmpName);
  var fetchedDate = AdbNowText_(); // 取得日時（書き出しを始めた日時）
  var head = AdbSheetHeaderRows_(fetchedDate);
  var colCount = head[1].length;
  tmp.getRange(1, 1, 2, colCount).setNumberFormat(ADB_SHEETS_TEXT_FORMAT).setValues(head);
  tmp.getRange(1, 1, 1, 1).setFontWeight("bold");
  tmp.getRange(2, 1, 1, colCount).setBackground(ADB_EXPORT_HEADER_BG).setFontColor(ADB_EXPORT_HEADER_FONT).setFontWeight("bold");
  tmp.setFrozenRows(2);
  return {
    runId: Utilities.getUuid(), startedAt: new Date().getTime(), pageToken: "", nextRow: 3, count: 0, steps: 0,
    trigger: opts.trigger, by: opts.by, fetchedDate: fetchedDate, sheetName: name,
    emailFilter: AdbRosterEmailFilterResolve_(AdbScriptProp_(ADB_PROP_ROSTER_EMAIL_FILTER)) // 途中で設定が変わっても 1 回の書き出しの中では同じ絞り込み
  };
}

/** 途中状態の名簿シート名。 */
function AdbStateSheetName_(state) {
  return (state && state.sheetName) ? String(state.sheetName) : AdbSharedSheetTabName_();
}

/** 入れ替えの成功後: 名簿シートと「お知らせ」シート以外のシートをすべて削除する（失敗しても書き出しは成功扱い）。 */
function AdbDeleteOtherSheets_(ss, name) {
  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    if (sheets[i].getName() === name || sheets[i].getName() === ADB_NOTICE_SHEET_NAME) continue;
    try { ss.deleteSheet(sheets[i]); } catch (e) { Logger.log("other sheet delete failed: " + e); }
  }
}

/** tmp を本番に入れ替える。途中で失敗したら本番を元の名前へ戻す。 */
function AdbPublishSwap_(ss, tmp, name) {
  var prod = ss.getSheetByName(name);
  if (prod) prod.setName(AdbOldSheetName_(name));
  try {
    tmp.setName(name);
  } catch (e) {
    if (prod) { try { prod.setName(name); } catch (e2) { Logger.log("rollback failed: " + e2); } }
    throw e;
  }
  if (prod) {
    try { ss.deleteSheet(prod); } catch (e3) { Logger.log("old sheet delete failed (次回の開始時に片付けます): " + e3); }
  }
}

/**
 * 書き出しの 1 ステップ（定期更新・手動更新で共用）。最終結果（成功・失敗）が確定したときだけ、ここで通知を 1 通送る。
 * @param {Object} opts { mode: "start"|"resume", runId?, budgetMs, trigger: "manual"|"schedule", by, allowMissing? }
 * @return {Object} { done, runId, count, steps, noop? }
 */
function AdbPublishStepCore_(opts) {
  var res;
  try {
    res = AdbWithScriptLock_(ADB_PUBLISH_LOCK_WAIT_MS, "別の書き出しが実行中です。しばらくしてからやり直してください", function() {
      return AdbPublishStepLocked_(opts);
    });
  } catch (err) {
    // 最終結果が「失敗」と記録されたときだけ通知する（実行中で始められなかった・別の操作で打ち切られた場合は送らない）。
    if (err && err.adbFinal) AdbNotifyPublishResult_({ kind: "failure", trigger: opts.trigger, by: opts.by, error: AdbErrorSummary_(err) });
    throw err;
  }
  // ロックを手放した後に、最後のステップで成功が確定したときだけ 1 通送る（途中のステップでは送らない）。
  if (res.done && !res.noop) AdbNotifyPublishResult_({ kind: "success", trigger: opts.trigger, by: opts.by, count: res.count });
  return res;
}

/** AdbPublishStepCore_ の中身（スクリプトロックの中で呼ぶ）。 */
function AdbPublishStepLocked_(opts) {
  var state = null, ss = null, recordFailure = true;
  try {
    state = AdbReadJsonProp_(ADB_PROP_PUB_STATE);
    ss = AdbSpreadsheet_();
    if (opts.mode === "start") {
      state = AdbPublishBegin_(ss, opts); // 古い途中状態は破棄してやり直す
    } else {
      if (!state || (opts.runId && state.runId !== opts.runId)) {
        recordFailure = false;
        if (opts.allowMissing) return { done: true, noop: true, runId: "", count: 0, steps: 0 };
        throw AdbError_("PUBLISH_SUPERSEDED", "書き出しが別の操作で中断されました。もう一度やり直してください");
      }
      if (new Date().getTime() - state.startedAt > ADB_PUBLISH_STATE_MAX_AGE_MS) {
        throw AdbError_("PUBLISH_EXPIRED", "書き出しの途中状態が古いため破棄しました。もう一度やり直してください");
      }
    }
    state.steps = (state.steps || 0) + 1;
    if (state.steps > ADB_PUBLISH_MAX_STEPS) throw AdbError_("PUBLISH_TOO_MANY_STEPS", "書き出しのステップ数が上限を超えました");

    var sheetName = AdbStateSheetName_(state);
    var tmp = ss.getSheetByName(AdbTmpSheetName_(sheetName));
    if (!tmp) throw AdbError_("PUBLISH_STATE", "一時シートが見つかりません");
    var colCount = ADB_STAFF_SHEET_COLUMNS.length;
    var started = new Date().getTime();
    var done = false;
    var isStaff = AdbRosterEmailMatcher_(typeof state.emailFilter === "string" ? AdbRosterEmailFilterResolve_(state.emailFilter) : AdbRosterEmailFilterResolve_(AdbScriptProp_(ADB_PROP_ROSTER_EMAIL_FILTER)));
    while (true) {
      var page = AdbFetchStaffPage_(state.pageToken);
      var rows = [];
      for (var i = 0; i < page.rows.length; i++) {
        if (isStaff(page.rows[i].email)) rows.push(page.rows[i]);
      }
      if (rows.length) {
        var need = state.nextRow + rows.length - 1;
        if (tmp.getMaxRows() < need) tmp.insertRowsAfter(tmp.getMaxRows(), need - tmp.getMaxRows());
        tmp.getRange(state.nextRow, 1, rows.length, colCount).setNumberFormat(ADB_SHEETS_TEXT_FORMAT).setValues(AdbStaffRowsToGrid_(rows));
        state.nextRow += rows.length;
        state.count += rows.length;
      }
      state.pageToken = page.nextPageToken || "";
      AdbWriteJsonProp_(ADB_PROP_PUB_STATE, state); // 行を書いた後に進捗を保存（再実行しても同じ位置を上書きするだけ）
      if (!state.pageToken) { done = true; break; }
      if (new Date().getTime() - started >= opts.budgetMs) break;
    }

    if (done) {
      if (state.count === 0) throw AdbError_("PUBLISH_EMPTY", "取得した職員が 0 件のため、本番シートは入れ替えません");
      // 更新日時（完了した日時）と自動更新の表示は、入れ替える前に一時シートへ書く（本番に出たときには揃っている）。
      var at = new Date().toISOString();
      AdbWriteTopPair_(tmp, ADB_SHEET_UPDATED_COL, ADB_SHEET_UPDATED_LABEL, at);
      AdbWriteTopPair_(tmp, ADB_SHEET_SCHEDULE_COL, ADB_SHEET_SCHEDULE_LABEL, AdbScheduleCellText_());
      AdbPublishSwap_(ss, tmp, sheetName);
      AdbDeleteOtherSheets_(ss, sheetName);
      AdbRecordPublishResult_({ ok: true, at: at, count: state.count, trigger: state.trigger, by: state.by });
      AdbDeleteProp_(ADB_PROP_PUB_STATE);
    }
    return { done: done, runId: state.runId, count: state.count, steps: state.steps };
  } catch (err) {
    if (recordFailure) {
      err.adbFinal = true; // 最終結果が「失敗」で確定した（通知の対象）
      // 本番シートには触れない。途中状態と一時シートは捨てて、次回は最初からやり直す。
      try { AdbDeleteProp_(ADB_PROP_PUB_STATE); } catch (e1) { /* ignore */ }
      try {
        if (ss) { var t = ss.getSheetByName(AdbTmpSheetName_(AdbStateSheetName_(state))); if (t && ss.getSheets().length > 1) ss.deleteSheet(t); }
      } catch (e2) { /* ignore */ }
      try {
        AdbRecordPublishResult_({
          ok: false, at: new Date().toISOString(), count: state ? state.count : 0,
          trigger: opts.trigger, by: opts.by, error: AdbErrorSummary_(err)
        });
      } catch (e3) { /* ignore */ }
    }
    throw err;
  }
}

// ---------------------------------------------------------------- 設定の保存（メニューから呼ぶ中身。画面に依存しない）

/**
 * 定期更新の頻度と実行時刻を保存する。「なし」以外を保存すると、保存した人のアカウントで指定時刻のトリガーを作り直し、
 * 実行担当者がその人になる。「なし」を保存すると担当者を空にし、保存した本人のトリガーを削除する
 * （以前の担当者のトリガーは次の起動時に自分で消える。時刻は変えない）。
 * @param {string} schedule none | yearly | twice | monthly
 * @param {number=} hour 0〜23 の整数（未指定は 3 時）
 */
function AdbSaveSchedule_(schedule, hour) {
  var me = AdbCurrentEmail_();
  if (!me) throw AdbError_("NO_EMAIL", "実行しているアカウントのメールアドレスを取得できません");
  if (!ADB_PUB_MONTHS.hasOwnProperty(schedule)) throw AdbError_("BAD_REQUEST", "頻度の値が正しくありません");
  var h = (hour === undefined || hour === null) ? ADB_PUBLISH_DEFAULT_HOUR : AdbParseHour_(hour);
  if (h === null) throw AdbError_("BAD_REQUEST", "実行時刻は 0〜23 の整数で指定してください");
  AdbWithSettingsLock_(function() {
    var props = PropertiesService.getScriptProperties();
    if (schedule === "none") {
      AdbDeleteMyTriggers_([ADB_PUB_TRIGGER_HANDLER]);
      props.setProperty(ADB_PROP_PUB_SCHEDULE, "none");
      props.setProperty(ADB_PROP_PUB_OWNER, "");
    } else {
      AdbInstallMyTrigger_(h); // 作れなければ例外（プロパティは変えない）
      props.setProperty(ADB_PROP_PUB_SCHEDULE, schedule);
      props.setProperty(ADB_PROP_PUB_HOUR, String(h));
      props.setProperty(ADB_PROP_PUB_OWNER, me);
    }
    AdbSyncScheduleCell_();
  });
  return AdbStatus_();
}

/** 通知先を保存する（カンマ・セミコロン・空白・改行区切り。空なら通知なし）。不正なものがあれば保存しない。 */
function AdbSaveNotifyEmails_(raw) {
  if (typeof raw !== "string") throw AdbError_("BAD_REQUEST", "通知先を指定してください");
  var list = AdbParseNotifyEmails_(raw);
  AdbWithSettingsLock_(function() {
    var props = PropertiesService.getScriptProperties();
    if (list.length) props.setProperty(ADB_PROP_NOTIFY_EMAILS, list.join(",")); else props.deleteProperty(ADB_PROP_NOTIFY_EMAILS);
  });
  return list;
}

/** 通知のタイミングを保存する（always | failure | none）。不正なら BAD_REQUEST。 */
function AdbSaveNotifyMode_(mode) {
  if (typeof mode !== "string" || !ADB_NOTIFY_MODE_LABELS.hasOwnProperty(mode)) throw AdbError_("BAD_REQUEST", "通知のタイミングの値が正しくありません");
  AdbWithSettingsLock_(function() {
    PropertiesService.getScriptProperties().setProperty(ADB_PROP_NOTIFY_MODE, mode);
  });
  return mode;
}

/** 入力されたシート名を検査して返す（前後の空白は除く。空文字は「未指定＝職員情報」）。不正なら BAD_REQUEST。 */
function AdbNormalizeSheetTabName_(raw) {
  if (typeof raw !== "string") throw AdbError_("BAD_REQUEST", "シート名を指定してください");
  var name = raw.trim();
  if (name.length > ADB_SHEET_TAB_MAX) throw AdbError_("BAD_REQUEST", "シート名は " + ADB_SHEET_TAB_MAX + " 文字以内で指定してください");
  if (/[\u0000-\u001f\u007f]/.test(name)) throw AdbError_("BAD_REQUEST", "シート名に制御文字は使えません");
  if (name === ADB_NOTICE_SHEET_NAME) throw AdbError_("BAD_REQUEST", "「" + ADB_NOTICE_SHEET_NAME + "」はお知らせ用のシート名なので使えません");
  return name;
}

/**
 * 名簿シートの名前を保存する（空文字なら「職員情報」）。今の名簿シートがあり、新しい名前のシートがまだ無ければ、その場で名前を変える
 * （中身はそのまま。ウェブアプリは名前が変わっても名簿シートを見つける）。新しい名前のシートが既にあるときは名前を変えず、
 * 次の書き出しでそのシートの中身を入れ替える。書き出しの途中状態は破棄する。
 * @return {Object} { changed, renamed, name }
 */
function AdbSaveSheetName_(raw) {
  var name = AdbNormalizeSheetTabName_(raw);
  return AdbWithSettingsLock_(function() {
    var props = PropertiesService.getScriptProperties();
    var before = AdbSharedSheetTabName_();
    if (name) props.setProperty(ADB_PROP_SHEET_TAB, name); else props.deleteProperty(ADB_PROP_SHEET_TAB);
    var after = name || ADB_DEFAULT_SHEET_NAME;
    if (before === after) return { changed: false, renamed: false, name: after };
    props.deleteProperty(ADB_PROP_PUB_STATE);
    var renamed = false;
    try {
      var ss = AdbSpreadsheet_();
      var cur = ss.getSheetByName(before);
      if (cur && !ss.getSheetByName(after)) { cur.setName(after); renamed = true; }
    } catch (e) {
      Logger.log("sheet rename failed: " + e);
    }
    return { changed: true, renamed: renamed, name: after };
  });
}

/** 今の設定と最終結果。 */
function AdbStatus_() {
  var me = AdbCurrentEmail_();
  var owner = AdbPubOwner_();
  return {
    schedule: AdbPubSchedule_(),
    hour: AdbPubHour_(),
    owner: owner,
    isOwner: !!owner && owner === me,
    hasMyTrigger: AdbHasMyTrigger_(),
    sheetName: AdbSharedSheetTabName_(),
    notifyEmails: AdbNotifyEmails_(),
    notifyMode: AdbNotifyMode_(),
    lastResult: AdbReadJsonProp_(ADB_PROP_PUB_LAST_RESULT),
    running: !!AdbReadJsonProp_(ADB_PROP_PUB_STATE)
  };
}

// ---------------------------------------------------------------- 起動時のお知らせ

/**
 * 「お知らせ」シートを用意する（無ければ末尾に雛形を作る。あれば中身はそのまま）。
 * 形式: A 列 = 見出し（タイトル / 本文 / 掲載開始 / 掲載終了）、B 列 = 値、C 列 = 説明。ウェブアプリは A 列の見出しを探して B 列を読む。
 * @return {Object} { sheet, created }
 */
function AdbEnsureNoticeSheet_(ss) {
  var sheet = ss.getSheetByName(ADB_NOTICE_SHEET_NAME);
  if (sheet) return { sheet: sheet, created: false };
  sheet = ss.insertSheet(ADB_NOTICE_SHEET_NAME, ss.getSheets().length);
  var rows = [
    ["項目", "内容（ここに書く）", "説明"],
    [ADB_NOTICE_LABELS.title, "", "空なら「お知らせ」"],
    [ADB_NOTICE_LABELS.body, "", "空ならお知らせを出しません。セル内の改行は Alt+Enter（Mac は ⌘+Enter）"],
    [ADB_NOTICE_LABELS.start, "", "空ならすぐ。例: 2026-12-01 または 2026-12-01 09:00（日本時間）"],
    [ADB_NOTICE_LABELS.end, "", "空なら無期限。日付だけならその日の終わりまで"],
    ["", "", ""],
    ["※", "", "タイトルか本文を変えると、「今後表示しない」にした人にももう一度表示されます（誤字の修正でも）。掲載期間だけの変更では再表示されません。ウェブアプリへの反映は最大 10 分遅れます。このシートは利用者全員が閲覧できます。"]
  ];
  sheet.getRange(1, 1, rows.length, 3).setNumberFormat(ADB_SHEETS_TEXT_FORMAT).setValues(rows);
  sheet.getRange(1, 1, 1, 3).setFontWeight("bold");
  try { sheet.setFrozenRows(1); } catch (e) { /* ignore */ }
  return { sheet: sheet, created: true };
}

/** 「お知らせ」シートの今の内容（メニューの表示用）。{ exists, title, hasBody, start, end }。 */
function AdbNoticeSummary_() {
  var sheet = AdbSpreadsheet_().getSheetByName(ADB_NOTICE_SHEET_NAME);
  if (!sheet) return { exists: false };
  var found = {};
  var last = sheet.getLastRow();
  var values = last >= 1 ? sheet.getRange(1, 1, Math.min(last, 50), 2).getValues() : [];
  values.forEach(function(row) {
    var label = String(row[0] === null || row[0] === undefined ? "" : row[0]).trim();
    Object.keys(ADB_NOTICE_LABELS).forEach(function(key) {
      if (label === ADB_NOTICE_LABELS[key] && !found.hasOwnProperty(key)) {
        var v = row[1];
        found[key] = Object.prototype.toString.call(v) === "[object Date]" ? Utilities.formatDate(v, ADB_TZ, "yyyy-MM-dd HH:mm") : String(v === null || v === undefined ? "" : v).trim();
      }
    });
  });
  return { exists: true, title: found.title || "", hasBody: !!found.body, start: found.start || "", end: found.end || "" };
}

function AdbNoticeSummaryText_(n) {
  if (!n.exists || !n.hasBody) return "お知らせ: なし";
  var period = (n.start || n.end) ? "（掲載 " + (n.start || "すぐ") + " 〜 " + (n.end || "無期限") + "）" : "";
  return "お知らせ: 「" + (n.title || "お知らせ") + "」" + period;
}

/** ISO 8601 の日時を日本時間の文字列にする。不正なら元の値。 */
function AdbIsoToJstText_(iso) {
  var ms = Date.parse(String(iso || ""));
  return isNaN(ms) ? String(iso || "") : Utilities.formatDate(new Date(ms), ADB_TZ, ADB_SHEET_DATETIME_FORMAT);
}

function AdbStatusText_(st) {
  var sched = st.schedule === "none" ? "なし（手動で更新します）" : ADB_PUB_LABELS[st.schedule] + " の " + st.hour + "時台（日本時間）";
  var lines = [
    "名簿シート: " + st.sheetName,
    "定期更新: " + sched,
    "実行担当者: " + (st.schedule === "none" ? "―" : (st.owner || "未設定") + (st.isOwner ? "（あなた）" : "")),
    "通知先: " + (st.notifyEmails.length ? st.notifyEmails.join(", ") : "なし"),
    "通知のタイミング: " + ADB_NOTIFY_MODE_LABELS[st.notifyMode]
  ];
  if (st.schedule !== "none" && st.isOwner && !st.hasMyTrigger) {
    lines.push("※ あなたの定期更新のトリガーが見つかりません。「定期更新の設定」を保存し直してください。");
  }
  var r = st.lastResult;
  if (!r) {
    lines.push("最終結果: まだありません");
  } else {
    lines.push("最終結果: " + (r.ok ? "成功" : "失敗") + "（" + (r.trigger === "schedule" ? "定期更新" : "手動更新") + "・" + AdbIsoToJstText_(r.at) + "）");
    if (r.ok) lines.push("件数: " + r.count + " 件"); else lines.push("エラー: " + (r.error || ""));
    if (r.by) lines.push("実行した人: " + r.by);
    if (r.note) lines.push("備考: " + r.note);
  }
  if (st.running) lines.push("※ 書き出しの途中です（続きは自動で実行されます）。");
  try { lines.push(AdbNoticeSummaryText_(AdbNoticeSummary_())); } catch (e) { /* 表示できなくても他は出す */ }
  return lines.join("\n");
}

// ---------------------------------------------------------------- メニュー

/** スプレッドシートを開いたとき、メニュー「名簿管理」を出す（編集できる人にだけ出る）。 */
function onOpen() {
  SpreadsheetApp.getUi().createMenu(ADB_MENU_NAME)
    .addItem("今すぐ更新（ディレクトリから書き出す）", "adbMenuPublishNow")
    .addSeparator()
    .addItem("定期更新の設定…", "adbMenuSchedule")
    .addItem("通知先メールアドレスの設定…", "adbMenuNotifyEmails")
    .addItem("通知のタイミングの設定…", "adbMenuNotifyMode")
    .addItem("名簿シート名の設定…", "adbMenuSheetName")
    .addSeparator()
    .addItem("お知らせの編集…", "adbMenuNotice")
    .addSeparator()
    .addItem("現在の設定と最終結果", "adbMenuStatus")
    .addToUi();
}

/** メニューの処理を実行し、例外は画面に出す。 */
function AdbMenuRun_(fn) {
  var ui = SpreadsheetApp.getUi();
  try {
    fn(ui);
  } catch (err) {
    ui.alert(ADB_MENU_NAME, "エラー: " + ((err && err.message) ? err.message : String(err)), ui.ButtonSet.OK);
  }
}

/** 入力欄つきのダイアログ。キャンセルしたら null、OK なら入力された文字列。 */
function AdbMenuPrompt_(ui, message) {
  var res = ui.prompt(ADB_MENU_NAME, message, ui.ButtonSet.OK_CANCEL);
  return res.getSelectedButton() === ui.Button.OK ? String(res.getResponseText()) : null;
}

function adbMenuPublishNow() {
  AdbMenuRun_(function(ui) {
    var name = AdbSharedSheetTabName_();
    var ok = ui.alert(ADB_MENU_NAME,
      "ディレクトリから職員情報を取得して、シート「" + name + "」を作り直します。\n" +
      "成功すると、このスプレッドシートの他のシート（「" + ADB_NOTICE_SHEET_NAME + "」を除く）はすべて削除されます。\n\n実行しますか？", ui.ButtonSet.OK_CANCEL);
    if (ok !== ui.Button.OK) return;
    var res = AdbRunPublish_({ mode: "start", trigger: "manual", by: AdbCurrentEmail_() });
    if (res.done) {
      ui.alert(ADB_MENU_NAME, "名簿を更新しました（" + res.count + " 件）。", ui.ButtonSet.OK);
    } else {
      ui.alert(ADB_MENU_NAME,
        "件数が多いため、1 回では終わりませんでした（ここまで " + res.count + " 件）。\n" +
        "続きは約 1 分後から自動で実行されます。終わるまで名簿シートは前の内容のままです。\n" +
        "結果は「現在の設定と最終結果」（通知先を設定していればメール）で確認できます。", ui.ButtonSet.OK);
    }
  });
}

function adbMenuSchedule() {
  AdbMenuRun_(function(ui) {
    var st = AdbStatus_();
    var a = AdbMenuPrompt_(ui,
      "定期更新の頻度を番号で入力してください。\n" +
      "  0 = なし\n  1 = 毎年4/1\n  2 = 毎年4/1と10/1\n  3 = 毎月1日\n\n" +
      "現在: " + ADB_PUB_LABELS[st.schedule] + (st.schedule === "none" ? "" : "（" + st.hour + "時台）") + "\n" +
      "保存すると、あなたが実行担当者になります（あなたのアカウントで定期実行されます）。");
    if (a === null) return;
    var t = a.trim();
    if (!/^[0-3]$/.test(t)) throw AdbError_("BAD_REQUEST", "0〜3 の番号を入力してください");
    var schedule = ADB_PUB_CHOICES[Number(t)];
    var hour = st.hour;
    if (schedule !== "none") {
      var b = AdbMenuPrompt_(ui, "実行時刻を 0〜23 の整数で入力してください（日本時間。実際の実行は指定した時刻から 1 時間以内のどこか）。\n現在: " + st.hour);
      if (b === null) return;
      if (!/^\d{1,2}$/.test(b.trim())) throw AdbError_("BAD_REQUEST", "実行時刻は 0〜23 の整数で指定してください");
      hour = Number(b.trim());
    }
    ui.alert(ADB_MENU_NAME, "保存しました。\n\n" + AdbStatusText_(AdbSaveSchedule_(schedule, hour)), ui.ButtonSet.OK);
  });
}

function adbMenuNotifyEmails() {
  AdbMenuRun_(function(ui) {
    var cur = AdbNotifyEmails_();
    var a = AdbMenuPrompt_(ui,
      "定期更新・手動更新の結果を知らせるメールアドレスを入力してください（カンマ区切りで " + ADB_NOTIFY_MAX + " 件まで。空にすると通知しません）。\n" +
      "現在: " + (cur.length ? cur.join(", ") : "なし"));
    if (a === null) return;
    var list = AdbSaveNotifyEmails_(a);
    ui.alert(ADB_MENU_NAME, list.length ? "保存しました: " + list.join(", ") : "通知先を空にしました（通知しません）。", ui.ButtonSet.OK);
  });
}

function adbMenuNotifyMode() {
  AdbMenuRun_(function(ui) {
    var cur = AdbNotifyMode_();
    var a = AdbMenuPrompt_(ui,
      "更新（手動・定期）の結果をメールで知らせるタイミングを番号で入力してください。\n" +
      "  0 = " + ADB_NOTIFY_MODE_LABELS.none + "\n  1 = " + ADB_NOTIFY_MODE_LABELS.always + "\n  2 = " + ADB_NOTIFY_MODE_LABELS.failure + "\n\n" +
      "現在: " + ADB_NOTIFY_MODE_LABELS[cur] + "\n" +
      "通知先: " + (AdbNotifyEmails_().length ? AdbNotifyEmails_().join(", ") : "なし（「通知先メールアドレスの設定」で指定してください）"));
    if (a === null) return;
    var t = a.trim();
    if (!/^[0-2]$/.test(t)) throw AdbError_("BAD_REQUEST", "0〜2 の番号を入力してください");
    var mode = AdbSaveNotifyMode_(ADB_NOTIFY_MODE_CHOICES[Number(t)]);
    ui.alert(ADB_MENU_NAME, "保存しました: " + ADB_NOTIFY_MODE_LABELS[mode], ui.ButtonSet.OK);
  });
}

function adbMenuSheetName() {
  AdbMenuRun_(function(ui) {
    var a = AdbMenuPrompt_(ui,
      "名簿シートの名前を入力してください（空にすると「" + ADB_DEFAULT_SHEET_NAME + "」）。\n現在: " + AdbSharedSheetTabName_());
    if (a === null) return;
    var res = AdbSaveSheetName_(a);
    var msg = !res.changed ? "変更はありません（「" + res.name + "」）。"
      : res.renamed ? "シートの名前を「" + res.name + "」に変えました。"
      : "保存しました。次の更新で「" + res.name + "」に書き出します（「今すぐ更新」を実行してください）。";
    ui.alert(ADB_MENU_NAME, msg, ui.ButtonSet.OK);
  });
}

function adbMenuStatus() {
  AdbMenuRun_(function(ui) {
    ui.alert(ADB_MENU_NAME, AdbStatusText_(AdbStatus_()), ui.ButtonSet.OK);
  });
}

function adbMenuNotice() {
  AdbMenuRun_(function(ui) {
    var res = AdbEnsureNoticeSheet_(AdbSpreadsheet_());
    try { res.sheet.activate(); } catch (e) { /* ignore */ }
    ui.alert(ADB_MENU_NAME,
      (res.created ? "シート「" + ADB_NOTICE_SHEET_NAME + "」を作りました。\n" : "") +
      "このシートの B 列にタイトル・本文・掲載期間を書くと、職員情報検索の起動時に利用者へ表示されます。\n" +
      "本文を空にするとお知らせを出しません。\n\n" +
      "・利用者が「今後表示しない」を選ぶと、同じお知らせは出ません。\n" +
      "・タイトルか本文を変えると、新しいお知らせとして全員にもう一度出ます。\n" +
      "・反映まで最大 10 分かかります。\n\n" + AdbNoticeSummaryText_(AdbNoticeSummary_()), ui.ButtonSet.OK);
  });
}
