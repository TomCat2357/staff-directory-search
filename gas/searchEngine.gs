/**
 * searchEngine.gs
 * サーバー側の職員検索（名簿の前処理・検索語の解釈・絞り込み）。以前ブラウザにあった検索エンジンと同じ挙動。
 *   構文: 単語は全列、「列名:値」は列指定、空白は AND、or / and、括弧（語にくっついていてもよい。対応の無い括弧は値）、; （全角も）は OR。
 *         値は正規表現（不正ならリテラル扱い）。全角半角・大文字小文字・ひらがなカタカナは区別しない。
 * 名簿の 1 行は配列 [name, family, given, email, email2, phone, department, title]（ADB_ROSTER_FIELDS の並び）で持つ。
 */

var ADB_ROSTER_FIELDS = ["name", "family", "given", "email", "email2", "phone", "department", "title"];

// 列の別名表。MULTI は複数列を同時に探す別名（mail は mail1 / mail2 の両方）。
var ADB_SEARCH_COLUMN_ALIASES = [
  { key: "name", aliases: ["氏名", "名前", "name"] },
  { key: "email", aliases: ["メール", "メールアドレス", "mail1", "email"] },
  { key: "email2", aliases: ["メールアドレス2", "メール2", "ローマ字", "mail2", "email2"] },
  { key: "phone", aliases: ["電話", "所属電話番号", "電話番号", "tel", "phone"] },
  { key: "department", aliases: ["所属", "department", "dept", "部署"] },
  { key: "title", aliases: ["役職", "title", "職位"] },
  // 検索だけに使う列
  { key: "family", aliases: ["氏", "姓", "苗字", "family"] },
  { key: "given", aliases: ["名", "given"] }
];
var ADB_SEARCH_MULTI_ALIASES = [{ aliases: ["mail"], columns: ["email", "email2"] }];

/** 検索用の正規化: NFKC・小文字・カタカナ→ひらがな・連続空白の圧縮。 */
function AdbNormalizeJaText_(s) {
  return (s === null || s === undefined ? "" : String(s))
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, function(c) { return String.fromCharCode(c.charCodeAt(0) - 0x60); })
    .replace(/\s+/g, " ")
    .trim();
}

/** 表示名向け: 半角カタカナ（濁点・半濁点・中点を含む）の連続だけを全角カタカナにする。他の文字は変えない。 */
function AdbToFullWidthKatakana_(s) {
  return (s === null || s === undefined ? "" : String(s)).replace(/[｡-ﾟ]+/g, function(run) { return run.normalize("NFKC"); });
}

/** 別名（例: 所属・tel・mail）から列名の配列を返す。該当なしは null。 */
function AdbResolveColumnKeys_(token) {
  var normalized = AdbNormalizeJaText_(token);
  if (!normalized) return null;
  var i, j;
  for (i = 0; i < ADB_SEARCH_MULTI_ALIASES.length; i++) {
    for (j = 0; j < ADB_SEARCH_MULTI_ALIASES[i].aliases.length; j++) {
      if (AdbNormalizeJaText_(ADB_SEARCH_MULTI_ALIASES[i].aliases[j]) === normalized) return ADB_SEARCH_MULTI_ALIASES[i].columns;
    }
  }
  for (i = 0; i < ADB_SEARCH_COLUMN_ALIASES.length; i++) {
    for (j = 0; j < ADB_SEARCH_COLUMN_ALIASES[i].aliases.length; j++) {
      if (AdbNormalizeJaText_(ADB_SEARCH_COLUMN_ALIASES[i].aliases[j]) === normalized) return [ADB_SEARCH_COLUMN_ALIASES[i].key];
    }
  }
  return null;
}

function AdbEscapeRegExp_(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 値を正規表現にする。不正な正規表現は文字どおりの一致に退避する（例外を投げない）。 */
function AdbCompileSearchRegex_(source) {
  var src = source === null || source === undefined ? "" : String(source);
  try {
    return new RegExp(src, "i");
  } catch (e) {
    return new RegExp(AdbEscapeRegExp_(src), "i");
  }
}

// グループ化の括弧のトークン。値の "(" ")" と区別するため、入力に現れない制御文字を前に付ける。
var ADB_GROUP_OPEN = "\u0001(";
var ADB_GROUP_CLOSE = "\u0001)";

/**
 * 空白区切りの語を、グループ化の括弧と値に分ける。語の先頭の "(" と末尾の ")" は空白で区切らなくても括弧として扱う
 * （例: "(所属:総務" "田中)"）。対応する相手が無い括弧は値の一部のまま残す（例: 単独の "(" は "(" という検索語）。
 * 語の途中の括弧（例: "所属:(総務|企画)課"）は正規表現の一部。
 */
function AdbSplitGroupParens_(raw) {
  var words = [];
  var stack = [];
  for (var i = 0; i < raw.length; i++) {
    if (raw[i] === ";") { words.push(null); continue; }
    var m = /^(\(*)([\s\S]*?)(\)*)$/.exec(raw[i]);
    var w = { open: m[1].length, core: m[2], close: m[3].length, openUsed: 0, closeUsed: 0 };
    for (var k = 0; k < w.open; k++) stack.push(w);
    for (k = 0; k < w.close && stack.length; k++) { stack.pop().openUsed++; w.closeUsed++; }
    words.push(w);
  }
  var out = [];
  for (i = 0; i < words.length; i++) {
    w = words[i];
    if (!w) { out.push(";"); continue; }
    for (k = 0; k < w.openUsed; k++) out.push(ADB_GROUP_OPEN);
    var text = new Array(w.open - w.openUsed + 1).join("(") + w.core + new Array(w.close - w.closeUsed + 1).join(")");
    if (text) out.push(text);
    for (k = 0; k < w.closeUsed; k++) out.push(ADB_GROUP_CLOSE);
  }
  return out;
}

/**
 * 正規化済みの検索語をトークンに分ける。括弧は AdbSplitGroupParens_ のとおり。
 * ";" は前後の空白の有無を問わず "or"。先頭・末尾・連続・or や括弧の隣の ";" は無視する（空の条件を作らないため）。
 */
function AdbTokenizeWithParens_(normalized) {
  var raw = AdbSplitGroupParens_(normalized.replace(/[\u0000-\u001f]/g, "").replace(/;/g, " ; ").split(" ").filter(function(t) { return t.length > 0; }));
  var tokens = [];
  for (var i = 0; i < raw.length; i++) {
    if (raw[i] !== ";") { tokens.push(raw[i]); continue; }
    var prev = tokens[tokens.length - 1];
    var j = i + 1;
    while (raw[j] === ";") j++;
    var next = raw[j];
    if (prev === undefined || prev === "or" || prev === "and" || prev === ADB_GROUP_OPEN) continue;
    if (next === undefined || next === "or" || next === "and" || next === ADB_GROUP_CLOSE) continue;
    tokens.push("or");
  }
  return tokens;
}

/** 1 トークンを「別名:値」なら列指定、それ以外は全列の value ノードにする。column は列名の配列、または "all"。 */
function AdbParseValueToken_(token) {
  var colonIndex = token.indexOf(":");
  if (colonIndex > -1) {
    var columns = AdbResolveColumnKeys_(token.slice(0, colonIndex));
    var valuePart = token.slice(colonIndex + 1);
    if (columns && valuePart) return { type: "value", column: columns, value: valuePart };
  }
  return { type: "value", column: "all", value: token };
}

function AdbParseOrExpr_(tokens, pos) {
  var children = [];
  var r = AdbParseAndExpr_(tokens, pos);
  children.push(r.node);
  pos = r.pos;
  while (tokens[pos] === "or") {
    r = AdbParseAndExpr_(tokens, pos + 1);
    children.push(r.node);
    pos = r.pos;
  }
  return { node: children.length === 1 ? children[0] : { type: "or", children: children }, pos: pos };
}

function AdbParseAndExpr_(tokens, pos) {
  var children = [];
  while (pos < tokens.length && tokens[pos] !== "or" && tokens[pos] !== ADB_GROUP_CLOSE) {
    if (tokens[pos] === "and") { pos++; continue; }
    if (tokens[pos] === ADB_GROUP_OPEN) {
      var inner = AdbParseOrExpr_(tokens, pos + 1);
      pos = inner.pos;
      if (tokens[pos] === ADB_GROUP_CLOSE) pos++;
      children.push(inner.node);
      continue;
    }
    children.push(AdbParseValueToken_(tokens[pos]));
    pos++;
  }
  if (children.length === 0) return { node: { type: "and", children: [] }, pos: pos };
  return { node: children.length === 1 ? children[0] : { type: "and", children: children }, pos: pos };
}

/** 検索語を構文木にする。空なら null。 */
function AdbParseSearchQuery_(rawQuery) {
  var normalized = AdbNormalizeJaText_(rawQuery);
  if (!normalized) return null;
  var tokens = AdbTokenizeWithParens_(normalized);
  if (tokens.length === 0) return null;
  return AdbParseOrExpr_(tokens, 0).node;
}

/** 「空の検索」: 構文木が null、または値ノードを 1 つも含まない（例 "( )"、"or"、";"）。検索しない。 */
function AdbSearchTreeIsEmpty_(node) {
  if (!node) return true;
  if (node.type === "value") return false;
  for (var i = 0; i < node.children.length; i++) {
    if (!AdbSearchTreeIsEmpty_(node.children[i])) return false;
  }
  return true;
}

/** 構文木を、正規化済みの 1 行（8 列の文字列配列）を受け取って真偽を返す関数にする。 */
function AdbCompileSearchNode_(node) {
  if (node.type === "value") {
    var regex = AdbCompileSearchRegex_(node.value);
    var cols = [];
    var i;
    if (node.column === "all") {
      for (i = 0; i < ADB_ROSTER_FIELDS.length; i++) cols.push(i);
    } else {
      for (i = 0; i < node.column.length; i++) cols.push(ADB_ROSTER_FIELDS.indexOf(node.column[i]));
    }
    return function(indexed) {
      for (var k = 0; k < cols.length; k++) if (regex.test(indexed[cols[k]])) return true;
      return false;
    };
  }
  var matchers = node.children.map(AdbCompileSearchNode_);
  if (node.type === "or") {
    return matchers.length === 0 ? function() { return true; } : function(indexed) {
      for (var k = 0; k < matchers.length; k++) if (matchers[k](indexed)) return true;
      return false;
    };
  }
  return function(indexed) {
    for (var k = 0; k < matchers.length; k++) if (!matchers[k](indexed)) return false;
    return true;
  };
}

/**
 * rows（行の配列。並びがそのまま「ランダム番号」）を構文木で絞り込む。
 * 番号順に走査し、合う人数を数えながら最初の limit 件（行と番号）を集める。
 * @return {{ total: number, hits: Array<{ num: number, row: Array }> }}
 */
function AdbSearchRoster_(rows, tree, limit) {
  var matches = AdbCompileSearchNode_(tree);
  var total = 0;
  var hits = [];
  for (var n = 0; n < rows.length; n++) {
    var row = rows[n];
    var indexed = [];
    for (var c = 0; c < ADB_ROSTER_FIELDS.length; c++) indexed.push(AdbNormalizeJaText_(row[c]));
    if (!matches(indexed)) continue;
    total++;
    if (hits.length < limit) hits.push({ num: n, row: row });
  }
  return { total: total, hits: hits };
}

// ---------------------------------------------------------------- 名簿の前処理（シートの行 → 検索用の行）

/** 氏（苗字）と名。シートに「氏」「名」があればそれを、無い（以前の形式の）ときは氏名を最初の空白で分けて補う。 */
function AdbSplitName_(row) {
  var family = String(row.family === null || row.family === undefined ? "" : row.family).trim();
  var given = String(row.given === null || row.given === undefined ? "" : row.given).trim();
  if (family || given) return { family: AdbToFullWidthKatakana_(family), given: AdbToFullWidthKatakana_(given) };
  var parts = String(row.name === null || row.name === undefined ? "" : row.name).trim().split(/[\s　]+/);
  return { family: AdbToFullWidthKatakana_(parts[0] || ""), given: AdbToFullWidthKatakana_(parts.slice(1).join(" ")) };
}

/** emails（重複なし）からプライマリ以外の 1 件（ローマ字氏名のアドレスなど）。無ければ ""。 */
function AdbPickRomajiEmail_(emails, primaryEmail) {
  if (!emails || !emails.length) return "";
  var primaryLower = String(primaryEmail || "").toLowerCase();
  for (var i = 0; i < emails.length; i++) {
    if (emails[i] && String(emails[i]).toLowerCase() !== primaryLower) return emails[i];
  }
  return "";
}

/**
 * シートから読んだ行（AdbDecodeStaffRow_ の結果）を、主メールが s / t で始まる人だけに絞り、
 * 検索用の行 [name, family, given, email, email2, phone, department, title] にする（emails は持たない）。
 */
function AdbPrepareRosterRows_(rows) {
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (!/^[st]/i.test(String(row.email === null || row.email === undefined ? "" : row.email).trim())) continue;
    var split = AdbSplitName_(row);
    out.push([
      AdbToFullWidthKatakana_(row.name), split.family, split.given, row.email,
      AdbPickRomajiEmail_(row.emails, row.email), row.phone, row.department, row.title
    ]);
  }
  return out;
}
