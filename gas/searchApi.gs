/**
 * searchApi.gs
 * 公開 RPC adbSearchStaff（サーバー側の検索）・adbGetSearchRemaining（残りの確認。コンソール用）と、利用者ごとの閲覧上限。
 * 名簿の全件をブラウザへ渡す口は無い。1 回の検索で返すのは番号の小さい順に最大 50 人（既定）で、
 * 返した人の番号を重複なしで数え、500 人に達したら（または検索 300 回に達したら）名簿のキャッシュが有効な間は検索できない。
 * これとは別に、日（日本時間の 0 時区切り）・月（暦の月）ごとの累計人数にも上限がある（1 日 500 人・1 か月 2,000 人）。
 * 結果を返すと人数の上限（窓・日・月のどれか）を超える検索は、結果を返さず SEARCH_LIMIT_EXCEEDED にする（数えない。条件を絞れば検索できる）。
 * 数値はどれも既定値で、スクリプトプロパティで上書きできる（limits.gs）。
 *
 * 利用者ごとの状態は UserProperties（追い出されない）の addressDB.searchQuota.v1:
 *   { windowEnd, gen, nums, carried, calls, lockedUntil }（時刻はミリ秒）
 *   windowEnd = 名簿キャッシュの失効時刻。gen = 数えた番号の名簿の世代。nums = その gen で返した番号。carried = 前の gen で数えた人数。
 *   UserProperties の 1 値は 9KB まで。nums は最大 500 個（上限を超える回は返さない）なので、名簿が 10 万人を超えない限り収まる。
 *
 * 日・月の累計は別のキー addressDB.searchQuotaPeriod.v1: { day: "yyyy-MM-dd", dayPeople, month: "yyyy-MM", monthPeople }
 *   窓の状態と違い、窓が切れても読み捨てない。日・月が変わった分だけ 0 に戻す。
 *   数えるのは「その窓の番号として新しく返した人数」。窓をまたいで同じ人を見ると二重に数える（安全側）。
 */

// 1 回の人数・窓ごとの人数と回数・1 日と 1 か月の人数の上限は limits.gs（既定値を埋め込み、スクリプトプロパティで上書きできる）。
var ADB_SEARCH_PERIOD_PROPERTY = "addressDB.searchQuotaPeriod.v1";
var ADB_JST_OFFSET_MS = 9 * 3600 * 1000; // ADB_TZ（Asia/Tokyo）は夏時間が無いので固定でよい
var ADB_SEARCH_QUERY_MAX_BYTES = 4096;
var ADB_SEARCH_QUOTA_PROPERTY = "addressDB.searchQuota.v1";
var ADB_SEARCH_LOCK_WAIT_MS = 10000;

/** 保存されている状態（生の文字列）を読む。窓が切れている・無い・壊れているときは null（= 新しい窓から）。 */
function AdbSearchQuotaParse_(raw, now) {
  var q;
  try { q = raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  if (!q || typeof q.windowEnd !== "number" || now >= q.windowEnd) return null;
  return {
    windowEnd: q.windowEnd,
    gen: typeof q.gen === "string" ? q.gen : "",
    nums: Array.isArray(q.nums) ? q.nums : [],
    carried: Number(q.carried) || 0,
    calls: Number(q.calls) || 0,
    lockedUntil: Number(q.lockedUntil) || 0
  };
}

/** 日本時間の日付 "yyyy-MM-dd" の 0 時（ミリ秒）。 */
function AdbJstDayStart_(ymd) {
  var p = ymd.split("-");
  return Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])) - ADB_JST_OFFSET_MS;
}

/** 日・月の累計を読む。日・月が変わった分は 0 に戻す。無い・壊れているときは 0 から。 */
function AdbSearchPeriodParse_(raw, now) {
  var day = Utilities.formatDate(new Date(now), ADB_TZ, "yyyy-MM-dd");
  var month = day.slice(0, 7);
  var p;
  try { p = raw ? JSON.parse(raw) : null; } catch (e) { p = null; }
  if (!p || typeof p !== "object") p = {};
  return {
    day: day,
    dayPeople: p.day === day ? Number(p.dayPeople) || 0 : 0,
    month: month,
    monthPeople: p.month === month ? Number(p.monthPeople) || 0 : 0
  };
}

/** 日・月の上限に達していれば、解除される時刻（ミリ秒）。達していなければ 0。月の上限を優先する（解除が遅い方）。 */
function AdbSearchPeriodLockedUntil_(d, limits) {
  if (d.monthPeople >= limits.monthMaxPeople) {
    var y = Number(d.month.slice(0, 4)), m = Number(d.month.slice(5, 7));
    return Date.UTC(y, m, 1) - ADB_JST_OFFSET_MS; // 翌月 1 日 0 時（日本時間）
  }
  if (d.dayPeople >= limits.dayMaxPeople) return AdbJstDayStart_(d.day) + 24 * 3600 * 1000; // 翌日 0 時
  return 0;
}

/**
 * 窓の上限で止まっていれば、解除される時刻（ミリ秒）。止まっていなければ 0。q は有効な窓の状態（AdbSearchQuotaParse_ の結果）か null。
 * 達した回に記録した lockedUntil に加え、上限を後から下げたとき（記録より上限が小さい）も、その窓の終わりまで止める。
 */
function AdbSearchWindowLockedUntil_(q, limits, now) {
  if (!q) return 0;
  if (q.lockedUntil && now < q.lockedUntil) return q.lockedUntil;
  if (q.carried + q.nums.length >= limits.windowMaxPeople || q.calls >= limits.windowMaxCalls) return q.windowEnd;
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
 * 今回返す番号 nums を数えて状態に書く（nums が空 = 該当なしは数えない）。残りはブラウザへ返さない。「記録してから返す」ため、呼び出し側は成功してから行を返すこと。
 * 拒否（SEARCH_LIMIT・SEARCH_LIMIT_EXCEEDED）・ロックが取れない（TEMPORARY_ERROR）・書き込みの失敗は例外。
 */
function AdbSearchRecord_(meta, nums, limits) {
  var lock = LockService.getUserLock();
  if (!lock.tryLock(ADB_SEARCH_LOCK_WAIT_MS)) throw AdbError_("TEMPORARY_ERROR", "検索が混み合っています。しばらくしてからやり直してください");
  try {
    var props = PropertiesService.getUserProperties();
    var now = Date.now();
    var raw = props.getProperty(ADB_SEARCH_QUOTA_PROPERTY); // ロックの中で読み直す
    var q = AdbSearchQuotaParse_(raw, now);
    var d = AdbSearchPeriodParse_(props.getProperty(ADB_SEARCH_PERIOD_PROPERTY), now);
    var periodUntil = AdbSearchPeriodLockedUntil_(d, limits);
    var windowUntil = AdbSearchWindowLockedUntil_(q, limits, now);
    if (periodUntil || windowUntil) throw AdbSearchLimitError_(Math.max(periodUntil, windowUntil));
    // 該当なしは回数に数えず、状態も書かない（上限中の拒否は上で済ませてある。0 件かどうかを上限中に知られないため）
    if (!nums.length) return;
    if (!q) {
      q = { windowEnd: meta.expireAt, gen: meta.gen, nums: [], carried: 0, calls: 0, lockedUntil: 0 };
    } else if (q.gen !== meta.gen) {
      // 窓の途中で名簿が作り直された（番号が振り直された）。数えた人数は持ち越し、枠を復活させない（二重に数えるが安全側）。
      q.carried += q.nums.length;
      q.nums = [];
      q.gen = meta.gen;
    }
    var fresh = [];
    for (var i = 0; i < nums.length; i++) if (q.nums.indexOf(nums[i]) < 0 && fresh.indexOf(nums[i]) < 0) fresh.push(nums[i]);
    var added = fresh.length; // 今回新しく返す人数（日・月の累計に足す）
    // 返すと窓・日・月のどれかの上限を超える回は、結果を返さず状態も書かない（数えない）。上限ちょうどまでは返す。
    var room = Math.min(limits.windowMaxPeople - q.carried - q.nums.length, limits.dayMaxPeople - d.dayPeople, limits.monthMaxPeople - d.monthPeople);
    if (added > room) throw AdbSearchExceedError_(room);
    q.calls += 1;
    q.nums = q.nums.concat(fresh);
    d.dayPeople += added;
    d.monthPeople += added;
    // 上限ちょうどに達した回・300 回目の結果は返し、その後の検索を窓の終わりまで拒否する（日・月は読むときに判定する）。
    if (q.carried + q.nums.length >= limits.windowMaxPeople || q.calls >= limits.windowMaxCalls) q.lockedUntil = q.windowEnd;
    props.setProperty(ADB_SEARCH_QUOTA_PROPERTY, JSON.stringify(q));
    props.setProperty(ADB_SEARCH_PERIOD_PROPERTY, JSON.stringify(d));
  } finally {
    lock.releaseLock();
  }
}

/**
 * 公開API: 職員を検索する。
 * @param {Object} payload { query: string }（UTF-8 で 4096 バイトまで）
 * @return {Object} { ok, total, rows, updatedAt }（残りの人数・回数は返さない）
 *   rows は番号の小さい順に最大 50 人（既定。ADB_SEARCH_MAX_ROWS）の { name, email, email2, phone, department, title }。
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
    var roster = AdbRosterGet_(cfg);
    AdbRosterEnsureAccess_(cfg, roster);
    var tree = AdbParseSearchQuery_(query);
    if (AdbSearchTreeIsEmpty_(tree)) { // 空の検索は検索せず、数えず、状態も書かない
      return { ok: true, total: 0, rows: [], updatedAt: roster.meta.updatedAt };
    }
    var found = AdbSearchRoster_(roster.rows, tree, limits.maxRows);
    var nums = found.hits.map(function(h) { return h.num; });
    AdbSearchRecord_(roster.meta, nums, limits);
    return {
      ok: true,
      total: found.total,
      rows: found.hits.map(function(h) {
        var r = h.row; // [name, family, given, email, email2, phone, department, title]
        return { name: r[0], email: r[3], email2: r[4], phone: r[5], department: r[6], title: r[7] };
      }),
      updatedAt: roster.meta.updatedAt
    };
  });
}

/**
 * 公開API（ブラウザの開発者ツールのコンソールから呼ぶ用。画面からは呼ばない）: 自分の残りの検索可能人数・検索回数を返す。
 * 読むだけで、回数にも人数にも数えず、状態も書かない。窓が切れていれば（または未検索なら）窓の分は上限いっぱい。
 * @return {Object} { ok, people, searches, windowPeople, dayPeople, monthPeople }
 *   people = 今あと何人表示できるか（窓・日・月の残りの少ない方）。windowPeople / dayPeople / monthPeople = それぞれの残り。
 */
function adbGetSearchRemaining() {
  return AdbSafeCall_(function() {
    var limits = AdbLimitsFromProps_(PropertiesService.getScriptProperties().getProperties());
    var props = PropertiesService.getUserProperties();
    var now = Date.now();
    var q = AdbSearchQuotaParse_(props.getProperty(ADB_SEARCH_QUOTA_PROPERTY), now);
    var d = AdbSearchPeriodParse_(props.getProperty(ADB_SEARCH_PERIOD_PROPERTY), now);
    var windowLocked = AdbSearchWindowLockedUntil_(q, limits, now) > 0;
    var windowPeople = windowLocked ? 0 : Math.max(0, limits.windowMaxPeople - (q ? q.carried + q.nums.length : 0));
    var dayPeople = Math.max(0, limits.dayMaxPeople - d.dayPeople);
    var monthPeople = Math.max(0, limits.monthMaxPeople - d.monthPeople);
    return {
      ok: true,
      people: Math.min(windowPeople, dayPeople, monthPeople),
      searches: windowLocked ? 0 : Math.max(0, limits.windowMaxCalls - (q ? q.calls : 0)),
      windowPeople: windowPeople,
      dayPeople: dayPeople,
      monthPeople: monthPeople
    };
  });
}
