/**
 * rosterCache.gs
 * 検索用の名簿をスクリプトキャッシュ（全利用者で共有）に分けて覚える。ブラウザには名簿を置かない。
 *
 * 構築（キャッシュに無い、またはチャンクが 1 つでも欠けたとき）: スクリプトロックを取り、取れたらキャッシュを見直してから
 * （二重構築を避ける）指定スプレッドシートを読み、前処理（searchEngine.gs）→ シャッフル → 分割 → 保存。
 * シャッフル後の位置（0 始まり）がその人の「ランダム番号」で、キャッシュが有効な間は振り直さない（構築時だけ振る）。
 * 検索結果は番号の小さい順に出すので、同じ検索なら同じ人が出る。検索の間はロックを持たない。
 *
 * キー: メタ adb.rosterMeta.v2|<tab>|<url>（設定ごと）= { gen, chunks, count, updatedAt, expireAt, emailFilter }
 *       チャンク adb.roster.v2|<gen>|<i> = 行の配列の JSON（1 チャンク 30,000 文字以下）
 *   v2: 行に正規化済みの列（9 番目）を持つ形。メタの emailFilter（絞り込み）が今の設定と違えばキャッシュは使わず作り直す。
 */

var ADB_ROSTER_CACHE_SEC = 21600; // CacheService の上限（6 時間）
// メタはチャンクより先に切れるようにする（通常の失効で「メタはあるのにチャンクが無い」を作らない）。
var ADB_ROSTER_META_SEC = ADB_ROSTER_CACHE_SEC - 60;
// CacheService の 1 値は 100KB だが、バイトか文字かが公式に書かれていない。30,000 文字なら UTF-8（最大 3 バイト）でも UTF-16（2 バイト）でも収まる。
var ADB_ROSTER_CHUNK_MAX_CHARS = 30000;
var ADB_ROSTER_PUT_BATCH = 5; // putAll 1 回あたりのチャンク数
var ADB_ROSTER_LOCK_WAIT_MS = 30000;
var ADB_ROSTER_META_PREFIX = "adb.rosterMeta.v2|";
var ADB_ROSTER_CHUNK_PREFIX = "adb.roster.v2|";
var ADB_ROSTER_ACCESS_KEY = "adb.rosterAccess.v1"; // UserCache: この利用者が名簿シートを開ける（確認済みの）gen

function AdbRosterMetaKey_(cfg) {
  return (ADB_ROSTER_META_PREFIX + cfg.tab + "|" + cfg.url).substring(0, 240);
}

function AdbRosterChunkKey_(gen, i) {
  return ADB_ROSTER_CHUNK_PREFIX + gen + "|" + i;
}

/** キャッシュにある名簿 { meta, rows }。メタが無い・壊れている・チャンクが欠けている・絞り込みが今の設定と違うときは null。 */
function AdbRosterLoadCached_(cfg) {
  var cache = CacheService.getScriptCache();
  var meta;
  try {
    var raw = cache.get(AdbRosterMetaKey_(cfg));
    meta = raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
  if (!meta || typeof meta.gen !== "string" || !(meta.chunks >= 1) || typeof meta.expireAt !== "number") return null;
  if (meta.emailFilter !== cfg.emailFilter) return null; // 絞り込みの設定が変わった（6 時間待たずに反映する）
  var keys = [];
  for (var i = 0; i < meta.chunks; i++) keys.push(AdbRosterChunkKey_(meta.gen, i));
  var rows = [];
  try {
    var got = cache.getAll(keys);
    for (var j = 0; j < keys.length; j++) {
      if (typeof got[keys[j]] !== "string") return null;
      rows = rows.concat(JSON.parse(got[keys[j]]));
    }
  } catch (e) { return null; }
  return { meta: meta, rows: rows, built: false };
}

/** 行（番号順）を JSON 1 チャンク 30,000 文字以下になるよう先頭から詰めて分け、各チャンクの JSON 文字列の配列にする。 */
function AdbRosterSplitChunks_(rows) {
  var chunks = [];
  var items = [];
  var len = 2; // "[" と "]"
  for (var i = 0; i < rows.length; i++) {
    var item = JSON.stringify(rows[i]);
    if (items.length > 0 && len + item.length + 1 > ADB_ROSTER_CHUNK_MAX_CHARS) {
      chunks.push("[" + items.join(",") + "]");
      items = [];
      len = 2;
    }
    items.push(item);
    len += item.length + 1;
  }
  if (items.length > 0) chunks.push("[" + items.join(",") + "]");
  return chunks;
}

/** 指定スプレッドシートを読み、前処理・シャッフルして保存する。ScriptLock を持っている間に呼ぶ。 */
function AdbRosterBuild_(cfg) {
  var read = AdbReadAllSheetRows_(cfg);
  var rows = AdbPrepareRosterRows_(read.rows, cfg.emailFilter);
  if (rows.length === 0) throw AdbSheetEmptyError_();
  for (var i = rows.length - 1; i > 0; i--) { // Fisher-Yates。以後の位置がランダム番号
    var j = Math.floor(Math.random() * (i + 1));
    var t = rows[i]; rows[i] = rows[j]; rows[j] = t;
  }
  var gen = Utilities.getUuid();
  var meta = { gen: gen, chunks: 0, count: rows.length, updatedAt: read.meta.updatedAt, expireAt: Date.now() + ADB_ROSTER_META_SEC * 1000, emailFilter: cfg.emailFilter };
  var chunks = AdbRosterSplitChunks_(rows);
  meta.chunks = chunks.length;
  try {
    var cache = CacheService.getScriptCache();
    for (var s = 0; s < chunks.length; s += ADB_ROSTER_PUT_BATCH) {
      var batch = {};
      for (var k = s; k < Math.min(s + ADB_ROSTER_PUT_BATCH, chunks.length); k++) batch[AdbRosterChunkKey_(gen, k)] = chunks[k];
      cache.putAll(batch, ADB_ROSTER_CACHE_SEC);
    }
    cache.put(AdbRosterMetaKey_(cfg), JSON.stringify(meta), ADB_ROSTER_META_SEC); // メタは最後（読む側はメタがあればチャンクがあるはず）
  } catch (e) {
    throw AdbError_("TEMPORARY_ERROR", "名簿を一時保存できませんでした。しばらくしてからやり直してください");
  }
  return { meta: meta, rows: rows, built: true };
}

/** 検索用の名簿 { meta, rows, built }。キャッシュに無ければ（ロックを取って）構築する。 */
function AdbRosterGet_(cfg) {
  if (!cfg.url) throw AdbSheetNotConfiguredError_();
  var cached = AdbRosterLoadCached_(cfg);
  if (cached) return cached;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(ADB_ROSTER_LOCK_WAIT_MS)) throw AdbError_("TEMPORARY_ERROR", "名簿を準備中です。しばらくしてからやり直してください");
  try {
    cached = AdbRosterLoadCached_(cfg); // 待っている間に別の実行が作ったかもしれない
    return cached || AdbRosterBuild_(cfg);
  } finally {
    lock.releaseLock();
  }
}

/**
 * スクリプトキャッシュは全利用者で共有なので、この利用者が名簿シートを開ける（閲覧権限がある）ことを、利用者ごと・gen ごとに 1 回確かめる。
 * 開けなければその例外をそのまま投げる。確認済みの gen は UserCache に覚える（利用者由来のキーは ScriptCache に書かない）。
 * この要求が自分で構築した場合は確認済みとみなす。
 */
function AdbRosterEnsureAccess_(cfg, roster) {
  var userCache = CacheService.getUserCache();
  var gen = roster.meta.gen;
  try { if (userCache.get(ADB_ROSTER_ACCESS_KEY) === gen) return; } catch (e) { /* 確認し直す */ }
  if (!roster.built) AdbOpenSharedSheet_(cfg);
  var left = Math.floor((roster.meta.expireAt - Date.now()) / 1000);
  try { userCache.put(ADB_ROSTER_ACCESS_KEY, gen, Math.min(Math.max(left, 1), ADB_ROSTER_CACHE_SEC)); } catch (e) { /* 覚えられなくても動く（次回また確認する） */ }
}
