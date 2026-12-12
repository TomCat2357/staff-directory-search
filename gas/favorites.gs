var ADB_FAVORITES_PROPERTY = "addressDB.favoriteSearches.v1";
var ADB_FAVORITES_SCHEMA_VERSION = 1;
var ADB_MAX_FAVORITES = 10;
var ADB_MAX_FAVORITES_JSON_BYTES = 9000;

function adbFavoriteKeys_(value, allowed) {
  Object.keys(value || {}).forEach(function (key) {
    if (allowed.indexOf(key) < 0) throw AdbError_("INVALID_ARGUMENT", "unknown favorite field: " + key);
  });
}

function adbFavoriteString_(value, name, maxBytes) {
  if (typeof value !== "string" || value.length === 0 || Utilities.newBlob(value).getBytes().length > maxBytes) {
    throw AdbError_("INVALID_ARGUMENT", "invalid favorite " + name);
  }
}

function adbFavoriteInteger_(value, name) {
  if (typeof value !== "number" || !isFinite(value) || Math.floor(value) !== value || value < 0 || value > 9007199254740991) {
    throw AdbError_("INVALID_ARGUMENT", "invalid favorite " + name);
  }
}

function adbFavoriteRevisionForSave_(value, name) {
  adbFavoriteInteger_(value, name);
  if (value >= 9007199254740991) throw AdbError_("REVISION_OVERFLOW", name + " overflow");
}

function adbValidateState_(state) {
  if (!state || typeof state !== "object") throw AdbError_("INVALID_ARGUMENT", "favorite state is required");
  adbFavoriteKeys_(state, ["items", "tombstones"]);
  if (!Array.isArray(state.items) || state.items.length > ADB_MAX_FAVORITES) throw AdbError_("INVALID_ARGUMENT", "invalid favorite count");
  var ids = {};
  state.items.forEach(function (item) {
    adbFavoriteKeys_(item, ["id", "name", "query", "savedAt", "updatedAt"]);
    adbFavoriteString_(item.id, "id", 128);
    if (ids[item.id]) throw AdbError_("INVALID_ARGUMENT", "duplicate favorite id");
    ids[item.id] = true;
    adbFavoriteString_(item.name, "name", 512);
    adbFavoriteString_(item.query, "query", 4096);
    adbFavoriteInteger_(item.savedAt, "savedAt");
    adbFavoriteInteger_(item.updatedAt, "updatedAt");
  });
  if (!state.tombstones || typeof state.tombstones !== "object" || Array.isArray(state.tombstones)) throw AdbError_("INVALID_ARGUMENT", "invalid tombstones");
  Object.keys(state.tombstones).forEach(function (id) { adbFavoriteString_(id, "tombstone id", 128); adbFavoriteInteger_(state.tombstones[id], "tombstone"); });
}

function adbValidateEnvelope_(value, requireInitialized, allowCasFields) {
  if (!value || typeof value !== "object") throw AdbError_("CORRUPT_STATE", "favorite state is corrupt");
  var allowed = ["initialized", "schemaVersion", "revision", "state"];
  if (allowCasFields) allowed = allowed.concat(["expectedInitialized", "expectedUserId", "sourceSyncedRevision"]);
  adbFavoriteKeys_(value, allowed);
  if (typeof value.initialized !== "boolean" || (requireInitialized && !value.initialized)) throw AdbError_("INVALID_ARGUMENT", "favorite state is not initialized");
  if (value.schemaVersion !== ADB_FAVORITES_SCHEMA_VERSION) throw AdbError_("INVALID_ARGUMENT", "unsupported favorite schema");
  adbFavoriteInteger_(value.revision, "revision");
  adbValidateState_(value.state);
}

/** 保存されている生の文字列を現在の状態にする。無ければ初期状態。壊れていれば CORRUPT_STATE。 */
function adbParseFavoritesRaw_(raw) {
  if (!raw) return { initialized: false, schemaVersion: ADB_FAVORITES_SCHEMA_VERSION, state: { items: [], tombstones: {} }, revision: 0 };
  var stored;
  try { stored = JSON.parse(raw); } catch (error) { throw AdbError_("CORRUPT_STATE", "favorite state is corrupt"); }
  try { adbValidateEnvelope_(stored, true); } catch (error) { error.code = "CORRUPT_STATE"; throw error; }
  return stored;
}

/** adbGetFavoriteSearches の戻り値（クライアントが起動時の読み込みに使う形）。 */
function adbFavoritesResult_(userId, raw) {
  var current = adbParseFavoritesRaw_(raw);
  return { ok: true, userId: userId, initialized: current.initialized, schemaVersion: current.schemaVersion, state: current.state, revision: current.revision };
}

function adbGetFavoriteSearches() {
  return AdbSafeCall_(function () {
    var userId = adbUserId_(); // 利用者 ID（userId.gs。メールアドレスは使わない）
    return adbFavoritesResult_(userId, PropertiesService.getUserProperties().getProperty(ADB_FAVORITES_PROPERTY));
  });
}

/** doGet 用。読み出し済みの生の値から、adbGetFavoriteSearches と同じ内容を作る。失敗は null。 */
function adbFavoritesFromRawOrNull_(userId, raw) {
  try { return userId ? adbFavoritesResult_(userId, raw) : null; } catch (e) { return null; }
}

function adbSaveFavoriteSearches(payload) {
  var lock = LockService.getUserLock();
  return AdbSafeCall_(function () {
    if (!lock.tryLock(5000)) throw AdbError_("TEMPORARY_ERROR", "favorite save is busy");
    try {
      adbFavoriteKeys_(payload, ["initialized", "expectedInitialized", "expectedUserId", "sourceSyncedRevision", "schemaVersion", "state", "revision"]);
      adbValidateEnvelope_(payload, false, true);
      if (typeof payload.expectedInitialized !== "boolean") throw AdbError_("INVALID_ARGUMENT", "expectedInitialized is required");
      adbFavoriteString_(payload.expectedUserId, "expectedUserId", 128);
      adbFavoriteRevisionForSave_(payload.revision, "revision");
      adbFavoriteRevisionForSave_(payload.sourceSyncedRevision, "sourceSyncedRevision");
      var properties = PropertiesService.getUserProperties();
      // 既に利用者のロックの中なので、ここでは作らない（読み込み時に作られている。無ければ不一致として扱う）。
      var userId = adbStoredUserId_();
      if (!userId || payload.expectedUserId !== userId) throw AdbError_("AUTH", "favorite user identity mismatch");
      var raw = properties.getProperty(ADB_FAVORITES_PROPERTY);
      var current = adbParseFavoritesRaw_(raw);
      adbFavoriteRevisionForSave_(current.revision, "current revision");
      if (payload.expectedInitialized !== current.initialized || payload.revision !== current.revision) return { ok: false, code: "CONFLICT", error: "favorite state changed", state: current.state, revision: current.revision, userId: userId, initialized: current.initialized, schemaVersion: ADB_FAVORITES_SCHEMA_VERSION };
      var baseRevision = Math.max(current.revision, payload.sourceSyncedRevision);
      if (baseRevision >= 9007199254740990) throw AdbError_("REVISION_OVERFLOW", "next revision overflow");
      var next = { initialized: true, schemaVersion: ADB_FAVORITES_SCHEMA_VERSION, state: payload.state, revision: baseRevision + 1 };
      var serialized = JSON.stringify(next);
      if (Utilities.newBlob(serialized).getBytes().length > ADB_MAX_FAVORITES_JSON_BYTES) throw AdbError_("STORAGE_LIMIT", "favorite storage limit exceeded");
      properties.setProperty(ADB_FAVORITES_PROPERTY, serialized);
      return { ok: true, userId: userId, initialized: true, schemaVersion: ADB_FAVORITES_SCHEMA_VERSION, state: next.state, revision: next.revision };
    } finally { lock.releaseLock(); }
  });
}
