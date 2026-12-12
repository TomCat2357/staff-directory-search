/**
 * searchApi.gs
 * 公開 RPC adbSearchStaff（サーバー側の検索）と、利用者ごとの閲覧上限。
 * 名簿の全件をブラウザへ渡す口は無い。1 回の検索で返すのは番号の小さい順に最大 100 人で、
 * 返した人の番号を重複なしで数え、999 人を超えたら（または検索 300 回に達したら）名簿のキャッシュが有効な間は検索できない。
 *
 * 利用者ごとの状態は UserProperties（追い出されない）の addressDB.searchQuota.v1:
 *   { windowEnd, gen, nums, carried, calls, lockedUntil }（時刻はミリ秒）
 *   windowEnd = 名簿キャッシュの失効時刻。gen = 数えた番号の名簿の世代。nums = その gen で返した番号。carried = 前の gen で数えた人数。
 *   UserProperties の 1 値は 9KB まで。nums は最大 約 1,100 個なので、名簿が 10 万人を超えない限り収まる。
 */

var ADB_SEARCH_MAX_ROWS = 100;      // 1 回の検索で返す人数
var ADB_SEARCH_MAX_PEOPLE = 999;    // キャッシュの有効な間に返せる人数（重複なし）
var ADB_SEARCH_MAX_CALLS = 300;     // キャッシュの有効な間の検索回数
var ADB_SEARCH_QUERY_MAX_BYTES = 4096; // lastQuery.gs の上限と同じ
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

function AdbSearchRemaining_(q) {
  return {
    people: Math.max(0, ADB_SEARCH_MAX_PEOPLE - (q ? q.carried + q.nums.length : 0)),
    searches: Math.max(0, ADB_SEARCH_MAX_CALLS - (q ? q.calls : 0))
  };
}

/**
 * 今回返す番号 nums を数えて状態に書き、その後の残りを返す（nums が空 = 該当なしは数えない）。「記録してから返す」ため、呼び出し側は成功してから行を返すこと。
 * 拒否（SEARCH_LIMIT）・ロックが取れない（TEMPORARY_ERROR）・書き込みの失敗は例外。
 */
function AdbSearchRecord_(meta, nums) {
  var lock = LockService.getUserLock();
  if (!lock.tryLock(ADB_SEARCH_LOCK_WAIT_MS)) throw AdbError_("TEMPORARY_ERROR", "検索が混み合っています。しばらくしてからやり直してください");
  try {
    var props = PropertiesService.getUserProperties();
    var now = Date.now();
    var raw = props.getProperty(ADB_SEARCH_QUOTA_PROPERTY); // ロックの中で読み直す
    var q = AdbSearchQuotaParse_(raw, now);
    if (q && q.lockedUntil && now < q.lockedUntil) {
      throw AdbError_("SEARCH_LIMIT", "検索の上限に達しました。" + Utilities.formatDate(new Date(q.lockedUntil), ADB_TZ, "HH:mm") + " まで検索できません");
    }
    // 該当なしは回数に数えず、状態も書かない（上限中の拒否は上で済ませてある。0 件かどうかを上限中に知られないため）
    if (!nums.length) return AdbSearchRemaining_(q);
    if (!q) {
      q = { windowEnd: meta.expireAt, gen: meta.gen, nums: [], carried: 0, calls: 0, lockedUntil: 0 };
    } else if (q.gen !== meta.gen) {
      // 窓の途中で名簿が作り直された（番号が振り直された）。数えた人数は持ち越し、枠を復活させない（二重に数えるが安全側）。
      q.carried += q.nums.length;
      q.nums = [];
      q.gen = meta.gen;
    }
    q.calls += 1;
    for (var i = 0; i < nums.length; i++) if (q.nums.indexOf(nums[i]) < 0) q.nums.push(nums[i]);
    // 超えた回・300 回目の結果は返し、その後の検索を窓の終わりまで拒否する。
    if (q.carried + q.nums.length > ADB_SEARCH_MAX_PEOPLE || q.calls >= ADB_SEARCH_MAX_CALLS) q.lockedUntil = q.windowEnd;
    props.setProperty(ADB_SEARCH_QUOTA_PROPERTY, JSON.stringify(q));
    return AdbSearchRemaining_(q);
  } finally {
    lock.releaseLock();
  }
}

/**
 * 公開API: 職員を検索する。
 * @param {Object} payload { query: string }（UTF-8 で 4096 バイトまで）
 * @return {Object} { ok, total, rows, remaining: { people, searches }, updatedAt }
 *   rows は番号の小さい順に最大 100 人の { name, email, email2, phone, department, title }。
 *   空の検索（値の無い検索語）は何も返さず、回数にも人数にも数えない。エラー時は rows も total も返さない。
 */
function adbSearchStaff(payload) {
  return AdbSafeCall_(function() {
    var query = payload ? payload.query : undefined;
    if (typeof query !== "string" || Utilities.newBlob(query).getBytes().length > ADB_SEARCH_QUERY_MAX_BYTES) {
      throw AdbError_("QUERY_TOO_LONG", "検索語が長すぎます");
    }
    var cfg = AdbSheetConfig_();
    var roster = AdbRosterGet_(cfg);
    AdbRosterEnsureAccess_(cfg, roster);
    var tree = AdbParseSearchQuery_(query);
    if (AdbSearchTreeIsEmpty_(tree)) { // 空の検索は検索せず、数えず、状態も書かない（今の残りを返すだけ）
      var q = AdbSearchQuotaParse_(PropertiesService.getUserProperties().getProperty(ADB_SEARCH_QUOTA_PROPERTY), Date.now());
      return { ok: true, total: 0, rows: [], remaining: AdbSearchRemaining_(q), updatedAt: roster.meta.updatedAt };
    }
    var found = AdbSearchRoster_(roster.rows, tree, ADB_SEARCH_MAX_ROWS);
    var nums = found.hits.map(function(h) { return h.num; });
    var remaining = AdbSearchRecord_(roster.meta, nums);
    return {
      ok: true,
      total: found.total,
      rows: found.hits.map(function(h) {
        var r = h.row; // [name, family, given, email, email2, phone, department, title]
        return { name: r[0], email: r[3], email2: r[4], phone: r[5], department: r[6], title: r[7] };
      }),
      remaining: remaining,
      updatedAt: roster.meta.updatedAt
    };
  });
}
