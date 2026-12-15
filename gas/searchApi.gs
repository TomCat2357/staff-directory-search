/**
 * searchApi.gs
 * 公開 RPC adbSearchStaff（サーバー側の検索）・adbGetSearchRemaining（残りの確認。コンソール用）と、利用者ごとの閲覧上限。
 * 名簿の全件をブラウザへ渡す口は無い。1 回の検索で返すのは番号の小さい順に最大 50 人（既定）で、
 * 返した人を（主メールアドレスのハッシュで）重複なしで数え、500 人に達したら（または検索 300 回に達したら）名簿のキャッシュが有効な間は検索できない。
 * これとは別に、日（日本時間の 0 時区切り）・週（日本時間の月曜 0 時区切り）・月（暦の月）ごとの累計人数にも上限がある（1 日 500 人・1 週 2,000 人・1 か月 2,000 人）。
 * 結果を返すと人数の上限（窓・日・週・月のどれか）を超える検索は、結果を返さず SEARCH_LIMIT_EXCEEDED にする（数えない。条件を絞れば検索できる）。
 * 数値はどれも既定値で、スクリプトプロパティで上書きできる（limits.gs）。1 回の人数以外は "inf" で無制限にできる。
 *
 * ページごとの取得: 1 回の呼び出しで返すのは、先頭 50 人（番号順。sort があれば、その 50 人の中を並べ替えた順）のうち
 * offset から limit 人だけ（画面の 1 ページ分）。数えるのは返した人だけなので、見ていないページの人は枠を使わない。
 * 検索の回数は、直前に数えた検索語と違うときだけ足す（同じ検索語のページ送り・並べ替えは数えない。件数は変わらず、新しい手がかりにならないため）。
 *
 * 利用者ごとの状態は UserProperties（追い出されない）:
 *   addressDB.searchQuota.v2 = { windowEnd, calls, lockedUntil, lockedReason, carried, lastQuery }（時刻はミリ秒）
 *     lockedReason = lockedUntil を記録した理由（"people" = 人数の上限 / "calls" = 回数の上限。以前の記録には無い）。
 *     回数の上限で止まっていても、直前の検索語（lastQuery）のページ送り・並べ替えはできる（人数の上限には従う）。
 *     windowEnd = 窓の終わり（窓を始めたときの名簿キャッシュの失効時刻）。carried = 旧形式（v1）から持ち越した人数。
 *     lastQuery = 直前に回数に数えた検索語のハッシュ（AdbSearchQueryKey_。検索語そのものは保存しない）。
 *   addressDB.searchQuotaSeen.v2.<i> = その窓で返した人の印（主メールアドレスを小文字にした SHA-256 の Base64 の先頭 8 文字）を
 *     区切りなしでつないだ文字列。1 値 9KB に収めるため 8,000 文字（1,000 人）ごとに分ける。
 *     メールアドレスそのものは保存しない。名簿が作り直されて番号が振り直されても同じ人は 1 人と数える（純粋な人数）。
 *     UserProperties は全体で 500KB までなので、窓の人数を "inf" にしても、1 つの窓で数えられるのはおよそ 5 万人まで。
 *
 * 日・週・月の累計は別のキー addressDB.searchQuotaPeriod.v1:
 *   { day: "yyyy-MM-dd", dayPeople, week: "yyyy-MM-dd"（その週の月曜）, weekPeople, month: "yyyy-MM", monthPeople }
 *   窓の状態と違い、窓が切れても読み捨てない。日・週・月が変わった分だけ 0 に戻す。
 *   数えるのは「その窓で新しく返した人数」。窓をまたいで同じ人を見ると二重に数える（安全側）。
 */

// 1 回の人数・窓ごとの人数と回数・1 日・1 週・1 か月の人数の上限は limits.gs（既定値を埋め込み、スクリプトプロパティで上書きできる）。
var ADB_SEARCH_PERIOD_PROPERTY = "addressDB.searchQuotaPeriod.v1";
var ADB_JST_OFFSET_MS = 9 * 3600 * 1000; // ADB_TZ（Asia/Tokyo）は夏時間が無いので固定でよい
var ADB_DAY_MS = 24 * 3600 * 1000;
var ADB_SEARCH_QUERY_MAX_BYTES = 4096;
var ADB_SEARCH_QUOTA_PROPERTY = "addressDB.searchQuota.v2";
var ADB_SEARCH_SEEN_PROPERTY_PREFIX = "addressDB.searchQuotaSeen.v2.";
var ADB_SEARCH_LEGACY_QUOTA_PROPERTY = "addressDB.searchQuota.v1"; // 番号で数えていた旧形式。読んだら人数だけ持ち越して消す
var ADB_SEARCH_TOKEN_LEN = 8;            // 人の印の長さ（Base64 で 48 ビット。数万人でも偶然の一致はほぼ起きない）
var ADB_SEARCH_SEEN_CHUNK_CHARS = 8000;  // 印を保存する 1 値の長さ（1,000 人分。UserProperties の 1 値 9KB に収める）
var ADB_SEARCH_LOCK_WAIT_MS = 10000;
var ADB_SEARCH_SORT_KEYS = ["name", "email", "email2", "phone", "department", "title"]; // 並べ替えられる列（画面に出す列だけ）
var ADB_SEARCH_SORT_COLUMN = { name: 0, email: 3, email2: 4, phone: 5, department: 6, title: 7 }; // 名簿の行（ADB_ROSTER_FIELDS）の位置

/** 検索語の印（直前の検索語と同じかを見るだけ。SHA-256 の Base64 の先頭 12 文字）。 */
function AdbSearchQueryKey_(query) {
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, "q:" + query, Utilities.Charset.UTF_8);
  return Utilities.base64Encode(digest).slice(0, 12);
}

/**
 * ページの指定 { offset, limit, sort } を読む。省略時は offset 0・limit maxRows・並べ替えなし（従来どおり先頭から全部）。
 * offset は 0 以上の整数、limit は 1〜maxRows の整数、sort は null か { key: 画面の列, dir: "asc"|"desc" }。不正は BAD_REQUEST。
 */
function AdbSearchPageParams_(payload, maxRows) {
  var bad = function() { return AdbError_("BAD_REQUEST", "検索の指定が正しくありません。画面を読み込み直してください"); };
  var isInt = function(v) { return typeof v === "number" && isFinite(v) && Math.floor(v) === v; };
  var offset = payload.offset === undefined ? 0 : payload.offset;
  var limit = payload.limit === undefined ? maxRows : payload.limit;
  if (!isInt(offset) || offset < 0 || !isInt(limit) || limit < 1 || limit > maxRows) throw bad();
  var sort = payload.sort === undefined ? null : payload.sort;
  if (sort !== null) {
    if (typeof sort !== "object" || ADB_SEARCH_SORT_KEYS.indexOf(sort.key) < 0 || (sort.dir !== "asc" && sort.dir !== "desc")) throw bad();
    sort = { key: sort.key, dir: sort.dir };
  }
  return { offset: offset, limit: limit, sort: sort };
}

/** hits（番号順）を sort の列で並べ替えた新しい配列。同じ値は番号順（昇順・降順とも）。sort が null ならそのまま。 */
function AdbSearchSortHits_(hits, sort) {
  if (!sort) return hits;
  var col = ADB_SEARCH_SORT_COLUMN[sort.key];
  var sign = sort.dir === "desc" ? -1 : 1;
  var text = function(v) { return v === null || v === undefined ? "" : String(v); };
  return hits.slice().sort(function(a, b) {
    var cmp = text(a.row[col]).localeCompare(text(b.row[col]), "ja");
    return cmp ? sign * cmp : a.num - b.num;
  });
}

/**
 * 名簿の 1 行（[name, family, given, email, ...]）から、その人の印（主メールアドレスを小文字にした SHA-256 の先頭 8 文字）を作る。
 * 主メールが空の行は、行の中身から作る（名簿の絞り込みで主メールのある人だけになるので、通常は起きない）。
 */
function AdbSearchPersonToken_(row) {
  var email = String(row[3] === null || row[3] === undefined ? "" : row[3]).trim().toLowerCase();
  var key = email ? "mail:" + email : "row:" + JSON.stringify(row.slice(0, ADB_ROSTER_FIELDS.length));
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, key, Utilities.Charset.UTF_8);
  return Utilities.base64Encode(digest).slice(0, ADB_SEARCH_TOKEN_LEN);
}

/** 旧形式（v1。返した番号で数えていた）の窓を読む。窓が切れている・無い・壊れているときは null。人数は carried に持ち越す。 */
function AdbSearchLegacyQuotaParse_(raw, now) {
  var q;
  try { q = raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  if (!q || typeof q.windowEnd !== "number" || now >= q.windowEnd) return null;
  return {
    windowEnd: q.windowEnd,
    calls: Number(q.calls) || 0,
    lockedUntil: Number(q.lockedUntil) || 0,
    lockedReason: "",
    carried: (Number(q.carried) || 0) + (Array.isArray(q.nums) ? q.nums.length : 0),
    lastQuery: "",
    seen: ""
  };
}

/**
 * 保存されている窓の状態を読む（all = UserProperties の getProperties の結果）。窓が切れている・無い・壊れているときは null（= 新しい窓から）。
 * 新しい形式が無ければ旧形式（v1）を読む。
 * @return {{windowEnd:number, calls:number, lockedUntil:number, carried:number, seen:string}|null}
 */
function AdbSearchQuotaLoad_(all, now) {
  var raw = all[ADB_SEARCH_QUOTA_PROPERTY];
  if (!raw) return AdbSearchLegacyQuotaParse_(all[ADB_SEARCH_LEGACY_QUOTA_PROPERTY], now);
  var q;
  try { q = JSON.parse(raw); } catch (e) { return null; }
  if (!q || typeof q.windowEnd !== "number" || now >= q.windowEnd) return null;
  var seen = "";
  for (var i = 0; ; i++) {
    var part = all[ADB_SEARCH_SEEN_PROPERTY_PREFIX + i];
    if (typeof part !== "string" || !part) break;
    seen += part;
  }
  seen = seen.slice(0, seen.length - seen.length % ADB_SEARCH_TOKEN_LEN);
  return {
    windowEnd: q.windowEnd,
    calls: Number(q.calls) || 0,
    lockedUntil: Number(q.lockedUntil) || 0,
    lockedReason: q.lockedReason === "people" || q.lockedReason === "calls" ? q.lockedReason : "",
    carried: Number(q.carried) || 0,
    lastQuery: typeof q.lastQuery === "string" ? q.lastQuery : "",
    seen: seen
  };
}

/** 窓で数えた人数（旧形式から持ち越した分を含む）。 */
function AdbSearchQuotaPeople_(q) {
  return q ? q.carried + q.seen.length / ADB_SEARCH_TOKEN_LEN : 0;
}

/** 窓の状態を書く。印を先に書き、使わなくなった分の値と旧形式を消してから、最後に窓の状態を書く。 */
function AdbSearchQuotaSave_(props, all, q) {
  var n = 0;
  for (var pos = 0; pos < q.seen.length; pos += ADB_SEARCH_SEEN_CHUNK_CHARS, n++) {
    props.setProperty(ADB_SEARCH_SEEN_PROPERTY_PREFIX + n, q.seen.slice(pos, pos + ADB_SEARCH_SEEN_CHUNK_CHARS));
  }
  for (var key in all) {
    if (key.indexOf(ADB_SEARCH_SEEN_PROPERTY_PREFIX) !== 0) continue;
    var idx = key.slice(ADB_SEARCH_SEEN_PROPERTY_PREFIX.length);
    if (!/^\d+$/.test(idx) || Number(idx) >= n) props.deleteProperty(key);
  }
  if (all[ADB_SEARCH_LEGACY_QUOTA_PROPERTY] !== undefined) props.deleteProperty(ADB_SEARCH_LEGACY_QUOTA_PROPERTY);
  props.setProperty(ADB_SEARCH_QUOTA_PROPERTY, JSON.stringify({ windowEnd: q.windowEnd, calls: q.calls, lockedUntil: q.lockedUntil, lockedReason: q.lockedReason, carried: q.carried, lastQuery: q.lastQuery }));
}

/** 日本時間の日付 "yyyy-MM-dd" の 0 時（ミリ秒）。 */
function AdbJstDayStart_(ymd) {
  var p = ymd.split("-");
  return Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])) - ADB_JST_OFFSET_MS;
}

/** 日本時間の日付 "yyyy-MM-dd" を含む週の月曜の日付 "yyyy-MM-dd"。 */
function AdbJstWeekStartDay_(ymd) {
  var p = ymd.split("-");
  var utc = Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  var dow = new Date(utc).getUTCDay(); // 0 = 日曜
  return new Date(utc - ((dow + 6) % 7) * ADB_DAY_MS).toISOString().slice(0, 10);
}

/** 日・週・月の累計を読む。日・週・月が変わった分は 0 に戻す。無い・壊れているときは 0 から。 */
function AdbSearchPeriodParse_(raw, now) {
  var day = Utilities.formatDate(new Date(now), ADB_TZ, "yyyy-MM-dd");
  var week = AdbJstWeekStartDay_(day);
  var month = day.slice(0, 7);
  var p;
  try { p = raw ? JSON.parse(raw) : null; } catch (e) { p = null; }
  if (!p || typeof p !== "object") p = {};
  return {
    day: day,
    dayPeople: p.day === day ? Number(p.dayPeople) || 0 : 0,
    week: week,
    weekPeople: p.week === week ? Number(p.weekPeople) || 0 : 0,
    month: month,
    monthPeople: p.month === month ? Number(p.monthPeople) || 0 : 0
  };
}

/** 日・週・月の上限に達していれば、解除される時刻（ミリ秒。達したもののうち最も遅い解除）。達していなければ 0。 */
function AdbSearchPeriodLockedUntil_(d, limits) {
  var until = 0;
  if (d.dayPeople >= limits.dayMaxPeople) until = Math.max(until, AdbJstDayStart_(d.day) + ADB_DAY_MS); // 翌日 0 時
  if (d.weekPeople >= limits.weekMaxPeople) until = Math.max(until, AdbJstDayStart_(d.week) + 7 * ADB_DAY_MS); // 翌週の月曜 0 時
  if (d.monthPeople >= limits.monthMaxPeople) {
    var y = Number(d.month.slice(0, 4)), m = Number(d.month.slice(5, 7));
    until = Math.max(until, Date.UTC(y, m, 1) - ADB_JST_OFFSET_MS); // 翌月 1 日 0 時（日本時間）
  }
  return until;
}

/**
 * 窓の上限で止まっていれば、解除される時刻（ミリ秒）。止まっていなければ 0。q は有効な窓の状態（AdbSearchQuotaLoad_ の結果）か null。
 * 達した回に記録した lockedUntil に加え、上限を後から下げたとき（記録より上限が小さい）も、その窓の終わりまで止める。
 * 上限が無制限（Infinity）なら、その項目では止めない。
 * queryKey が直前に数えた検索語（lastQuery）と同じ（ページ送り・並べ替え）なら、回数の上限では止めない（人数の上限では止める）。
 * lockedReason の無い以前の記録は、人数が上限に達していれば人数、そうでなければ回数で止めたものとみなす。
 */
function AdbSearchWindowLockedUntil_(q, limits, now, queryKey) {
  if (!q) return 0;
  var peopleFull = AdbSearchQuotaPeople_(q) >= limits.windowMaxPeople;
  var continuing = !!q.lastQuery && queryKey === q.lastQuery;
  if (q.lockedUntil && now < q.lockedUntil) {
    var reason = q.lockedReason || (peopleFull ? "people" : "calls");
    if (!(continuing && reason === "calls")) return q.lockedUntil;
  }
  if (peopleFull) return q.windowEnd;
  if (q.calls >= limits.windowMaxCalls && !continuing) return q.windowEnd;
  return 0;
}

function AdbSearchLimitError_(until) {
  return AdbError_("SEARCH_LIMIT", "検索の上限に達しました。" + Utilities.formatDate(new Date(until), ADB_TZ, "M/d HH:mm") + " まで検索できません");
}

/** 今回の結果を返すと上限を超えるときのエラー。room = あと何人表示できるか。 */
function AdbSearchExceedError_(room) {
  return AdbError_("SEARCH_LIMIT_EXCEEDED", "この検索の結果を表示すると検索の上限を超えるため、結果を表示しません。あと " + room + " 人まで表示できます。条件を絞って検索してください");
}

/**
 * 今回返す人の印 tokens（AdbSearchPersonToken_ の結果）を数えて状態に書く。total = 該当件数（0 = 該当なしは数えない）。
 * queryKey（AdbSearchQueryKey_）が直前に数えた検索語と同じなら回数は足さない（ページ送り・並べ替え）。違えば 1 回と数える
 * （ページが空（offset が範囲外）でも数える。件数だけを回数に数えずに取らせないため）。
 * 残りはブラウザへ返さない。「記録してから返す」ため、呼び出し側は成功してから行を返すこと。
 * 拒否（SEARCH_LIMIT・SEARCH_LIMIT_EXCEEDED）・ロックが取れない（TEMPORARY_ERROR）・書き込みの失敗は例外。
 */
function AdbSearchRecord_(meta, tokens, limits, queryKey, total) {
  var lock = LockService.getUserLock();
  if (!lock.tryLock(ADB_SEARCH_LOCK_WAIT_MS)) throw AdbError_("TEMPORARY_ERROR", "検索が混み合っています。しばらくしてからやり直してください");
  try {
    var props = PropertiesService.getUserProperties();
    var now = Date.now();
    var all = props.getProperties() || {}; // ロックの中で読み直す（読み出しは 1 回）
    var q = AdbSearchQuotaLoad_(all, now);
    var d = AdbSearchPeriodParse_(all[ADB_SEARCH_PERIOD_PROPERTY], now);
    var periodUntil = AdbSearchPeriodLockedUntil_(d, limits);
    var windowUntil = AdbSearchWindowLockedUntil_(q, limits, now, queryKey);
    if (periodUntil || windowUntil) throw AdbSearchLimitError_(Math.max(periodUntil, windowUntil));
    // 該当なしは回数に数えず、状態も書かない（上限中の拒否は上で済ませてある。0 件かどうかを上限中に知られないため）
    if (!total) return;
    if (!q) q = { windowEnd: meta.expireAt, calls: 0, lockedUntil: 0, lockedReason: "", carried: 0, lastQuery: "", seen: "" };
    var known = {};
    for (var pos = 0; pos < q.seen.length; pos += ADB_SEARCH_TOKEN_LEN) known[q.seen.substr(pos, ADB_SEARCH_TOKEN_LEN)] = true;
    var fresh = [];
    for (var i = 0; i < tokens.length; i++) {
      if (known[tokens[i]]) continue;
      known[tokens[i]] = true;
      fresh.push(tokens[i]);
    }
    var added = fresh.length; // 今回新しく返す人数（日・週・月の累計に足す）
    // 返すと窓・日・週・月のどれかの上限を超える回は、結果を返さず状態も書かない（数えない）。上限ちょうどまでは返す。
    var room = Math.min(limits.windowMaxPeople - AdbSearchQuotaPeople_(q), limits.dayMaxPeople - d.dayPeople,
      limits.weekMaxPeople - d.weekPeople, limits.monthMaxPeople - d.monthPeople);
    if (added > room) throw AdbSearchExceedError_(room);
    if (q.lastQuery !== queryKey) {
      q.calls += 1;
      q.lastQuery = queryKey;
    }
    q.seen += fresh.join("");
    d.dayPeople += added;
    d.weekPeople += added;
    d.monthPeople += added;
    // 上限ちょうどに達した回・300 回目の結果は返し、その後の検索を窓の終わりまで拒否する（日・週・月は読むときに判定する）。
    // 回数の上限で止めたときは、直前の検索語のページ送り・並べ替えだけは続けられる（AdbSearchWindowLockedUntil_）。
    if (AdbSearchQuotaPeople_(q) >= limits.windowMaxPeople) {
      q.lockedUntil = q.windowEnd;
      q.lockedReason = "people";
    } else if (q.calls >= limits.windowMaxCalls && q.lockedReason !== "people") {
      q.lockedUntil = q.windowEnd;
      q.lockedReason = "calls";
    }
    AdbSearchQuotaSave_(props, all, q);
    props.setProperty(ADB_SEARCH_PERIOD_PROPERTY, JSON.stringify(d));
  } finally {
    lock.releaseLock();
  }
}

/**
 * 公開API: 職員を検索する。
 * @param {Object} payload { query: string（UTF-8 で 4096 バイトまで）, offset?, limit?, sort?: { key, dir } }（AdbSearchPageParams_）
 * @return {Object} { ok, total, available, offset, rows, updatedAt, generation }（残りの人数・回数は返さない）
 *   見られるのは番号の小さい順に最大 50 人（既定。ADB_SEARCH_MAX_ROWS）で、available = その人数（min(total, 50)）。
 *   rows はその 50 人（sort があれば並べ替えた順）の offset から limit 人の { name, email, email2, phone, department, title }。
 *   generation = 名簿キャッシュの世代（変われば番号が振り直されたので、ブラウザは受け取り済みのページを捨てる）。
 *   空の検索（値の無い検索語）は何も返さず、回数にも人数にも数えない。エラー時は rows も total も返さない。
 */
function adbSearchStaff(payload) {
  return AdbSafeCall_(function() {
    var query = payload ? payload.query : undefined;
    if (typeof query !== "string" || Utilities.newBlob(query).getBytes().length > ADB_SEARCH_QUERY_MAX_BYTES) {
      throw AdbError_("QUERY_TOO_LONG", "検索語が長すぎます");
    }
    var scriptProps = PropertiesService.getScriptProperties().getProperties(); // 読み出しは 1 回
    var cfg = AdbSheetConfigFromProps_(scriptProps);
    var limits = AdbLimitsFromProps_(scriptProps);
    var pageOpt = AdbSearchPageParams_(payload, limits.maxRows);
    var roster = AdbRosterGet_(cfg);
    AdbRosterEnsureAccess_(cfg, roster);
    var tree = AdbParseSearchQuery_(query);
    if (AdbSearchTreeIsEmpty_(tree)) { // 空の検索は検索せず、数えず、状態も書かない
      return { ok: true, total: 0, available: 0, offset: pageOpt.offset, rows: [], updatedAt: roster.meta.updatedAt, generation: roster.meta.gen };
    }
    var found = AdbSearchRoster_(roster.rows, tree, limits.maxRows);
    var shown = AdbSearchSortHits_(found.hits, pageOpt.sort).slice(pageOpt.offset, pageOpt.offset + pageOpt.limit);
    var tokens = shown.map(function(h) { return AdbSearchPersonToken_(h.row); });
    AdbSearchRecord_(roster.meta, tokens, limits, AdbSearchQueryKey_(query), found.total);
    return {
      ok: true,
      total: found.total,
      available: found.hits.length,
      offset: pageOpt.offset,
      rows: shown.map(function(h) {
        var r = h.row; // [name, family, given, email, email2, phone, department, title]
        return { name: r[0], email: r[3], email2: r[4], phone: r[5], department: r[6], title: r[7] };
      }),
      updatedAt: roster.meta.updatedAt,
      generation: roster.meta.gen
    };
  });
}

/**
 * 公開API（ブラウザの開発者ツールのコンソールから呼ぶ用。画面からは呼ばない）: 自分の残りの検索可能人数・検索回数を返す。
 * 読むだけで、回数にも人数にも数えず、状態も書かない。窓が切れていれば（または未検索なら）窓の分は上限いっぱい。
 * @return {Object} { ok, people, searches, windowPeople, dayPeople, weekPeople, monthPeople }
 *   people = 今あと何人表示できるか（窓・日・週・月の残りの少ない方。回数の上限に達していても、直前の検索語のページ送りで使える分）。windowPeople / dayPeople / weekPeople / monthPeople = それぞれの残り。
 *   無制限（"inf"）の項目の残りは "inf"（すべて無制限なら people も "inf"）。
 */
function adbGetSearchRemaining() {
  return AdbSafeCall_(function() {
    var limits = AdbLimitsFromProps_(PropertiesService.getScriptProperties().getProperties());
    var all = PropertiesService.getUserProperties().getProperties() || {};
    var now = Date.now();
    var q = AdbSearchQuotaLoad_(all, now);
    var d = AdbSearchPeriodParse_(all[ADB_SEARCH_PERIOD_PROPERTY], now);
    var windowLocked = AdbSearchWindowLockedUntil_(q, limits, now) > 0; // 新しい検索語
    var pagingLocked = AdbSearchWindowLockedUntil_(q, limits, now, q ? q.lastQuery : undefined) > 0; // 直前の検索語のページ送り
    var windowPeople = pagingLocked ? 0 : Math.max(0, limits.windowMaxPeople - AdbSearchQuotaPeople_(q));
    var searches = windowLocked ? 0 : Math.max(0, limits.windowMaxCalls - (q ? q.calls : 0));
    var dayPeople = Math.max(0, limits.dayMaxPeople - d.dayPeople);
    var weekPeople = Math.max(0, limits.weekMaxPeople - d.weekPeople);
    var monthPeople = Math.max(0, limits.monthMaxPeople - d.monthPeople);
    var out = function(n) { return n === Infinity ? "inf" : n; };
    return {
      ok: true,
      people: out(Math.min(windowPeople, dayPeople, weekPeople, monthPeople)),
      searches: out(searches),
      windowPeople: out(windowPeople),
      dayPeople: out(dayPeople),
      weekPeople: out(weekPeople),
      monthPeople: out(monthPeople)
    };
  });
}
