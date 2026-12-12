// gas/*.gs（ウェブアプリ）と sheet/Code.gs（指定スプレッドシートに貼り付けるスクリプト）を Node の vm に読み込んで試すための偽物一式
// （PropertiesService / CacheService / LockService / ScriptApp / SpreadsheetApp / AdminDirectory / Session / Utilities /
// UrlFetchApp / MailApp / HtmlService / console）。テスト専用。
//   loadGas(init)   … ウェブアプリ。指定スプレッドシートは SpreadsheetApp.openByUrl で開く（env.ss）。
//   loadSheet(init) … 貼り付けるスクリプト。紐づくスプレッドシートは SpreadsheetApp.getActiveSpreadsheet（env.ss）。
// 同じ ss を両方に渡すと「貼り付けたスクリプトが書いた名簿をウェブアプリが読む」往復を試せる。
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const gasDir = path.resolve(here, "../../../gas");
const sheetDir = path.resolve(here, "../../../sheet");
export const plain = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

function makeHtmlOutput(env) {
  const out = {
    append: (h) => { env.html.push(h); return out; },
    setTitle: () => out,
    setFaviconUrl: (url) => {
      (env.faviconTried ||= []).push(url);
      if (env.faviconReject && env.faviconReject(url)) throw new Error("このファビコンの画像形式はサポートされていません");
      env.faviconUrl = url;
      return out;
    },
    setXFrameOptionsMode: () => out,
  };
  return out;
}

export function makeFakeSpreadsheet({ failRenameTo = null } = {}) {
  const sheets = [];
  const apis = new Map();
  const ss = {
    failRenameTo,
    sheetNames: () => sheets.map((s) => s.name),
    raw: (name) => sheets.find((s) => s.name === name),
    getSheets: () => sheets.map((s) => apis.get(s)),
    getSheetByName: (n) => { const s = sheets.find((x) => x.name === n); return s ? apis.get(s) : null; },
    insertSheet: (n) => ss.addSheet(n),
    deleteSheet: (api) => {
      if (sheets.length <= 1) throw new Error("last sheet");
      sheets.splice(sheets.indexOf(api._s), 1);
    },
    setSpreadsheetTimeZone() {},
    getUrl: () => "https://example.test/ss",
    getName: () => "fake",
    addSheet(name, grid = []) {
      const s = { name, grid: grid.map((r) => r.slice()), maxRows: Math.max(1000, grid.length), frozen: 0 };
      sheets.push(s);
      const api = {
        _s: s,
        getName: () => s.name,
        setName(n) { if (ss.failRenameTo === n) { ss.failRenameTo = null; throw new Error("rename failed"); } s.name = n; return api; },
        getLastRow() { let last = 0; s.grid.forEach((r, i) => { if (r && r.some((c) => c !== "" && c !== undefined)) last = i + 1; }); return last; },
        getLastColumn() { return s.grid.reduce((m, r) => Math.max(m, r ? r.length : 0), 0); },
        getMaxRows: () => s.maxRows,
        insertRowsAfter(_a, n) { s.maxRows += n; },
        setFrozenRows(n) { s.frozen = n; },
        autoResizeColumns() {},
        getRange(r, c, nr = 1, nc = 1) {
          const rng = {
            setNumberFormat() { return rng; }, setBackground() { return rng; }, setFontColor() { return rng; }, setFontWeight() { return rng; },
            setValues(v) {
              if (r - 1 + nr > s.maxRows) throw new Error("out of range");
              for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) {
                s.grid[r - 1 + i] = s.grid[r - 1 + i] || [];
                s.grid[r - 1 + i][c - 1 + j] = v[i][j];
              }
              return rng;
            },
            getValues() {
              const out = [];
              for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) row.push(((s.grid[r - 1 + i] || [])[c - 1 + j]) ?? ""); out.push(row); }
              return out;
            },
          };
          return rng;
        },
      };
      apis.set(s, api);
      return api;
    },
  };
  return ss;
}

const user = (local, extra = []) => ({
  id: local, primaryEmail: `${local}@city.example.jp`, name: { familyName: `氏${local}`, givenName: `名${local}` },
  emails: [{ address: `${local}@city.example.jp`, primary: true }, ...extra.map((a) => ({ address: a }))],
  organizations: [{ department: "総務課", title: "係長", primary: true }], phones: [{ value: "000-000-2111", type: "work" }], orgUnitPath: "/総務課",
});
export const fakeUser = user;

/**
 * env: { props, active, effective, ss, pages (User[][]), month, lockHeld, dirFailPage, cache, groups, groupMembers, ui }
 * ui: メニューのダイアログの偽物。env.ui.answers に応答（alert は "OK"/"CANCEL"、prompt は文字列 または null=キャンセル）を順に積む。
 *     無ければ alert は OK、prompt はキャンセル。出たダイアログは env.ui.shown に残る。
 */
function makeContext(init = {}) {
  const env = {
    props: new Map(Object.entries(init.props || {})),
    userProps: new Map(Object.entries(init.userProps || {})),
    reads: { user: 0, script: 0 }, // プロパティの読み出し回数（getProperty / getProperties / getKeys の合計）
    active: init.active ?? "", effective: init.effective ?? init.active ?? "",
    ss: init.ss || makeFakeSpreadsheet(), pages: init.pages || [], month: init.month ?? null,
    sheetsByUrl: init.sheetsByUrl || {}, opened: [], fetches: [], logs: [], html: [], faviconReject: init.faviconReject || null,
    cache: new Map(), cacheExp: new Map(), userCache: new Map(), userCacheExp: new Map(), cacheFails: false, timeShift: 0, userLockHeld: false, locks: { script: 0, user: 0 }, groups: init.groups || [], groupMembers: init.groupMembers || {},
    ui: { answers: [], shown: [], menus: [] },
    mails: [], mailFails: false, lockHeld: false, dirFailPage: null, openFails: false, triggers: [], created: [], nextId: 1, listCalls: 0,
    setUser(e) { env.active = e; env.effective = e; },
  };
  // 時刻を env.timeShift（ミリ秒）だけ進められる Date（キャッシュの期限切れ・上限の窓の終わりを試すため）。
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(RealDate.now() + env.timeShift); else super(...a); }
    static now() { return RealDate.now() + env.timeShift; }
  }
  // CacheService の偽物。本番で落ちるもの（1 値が 100KB（文字数で近似）超・キー 250 文字超）は例外にする。
  // store = 値の Map、exp = 期限（ミリ秒）の Map。テストは store.delete(key) で追い出し、env.timeShift で期限切れを再現できる。
  const makeCache = (store, exp) => {
    const checkKey = (k) => { if (typeof k !== "string" || k.length === 0 || k.length > 250) throw new Error("Argument too large: key"); };
    const checkVal = (v) => { if (String(v).length > 100 * 1024) throw new Error("Argument too large: value"); };
    const live = (k) => {
      if (!store.has(k)) return false;
      if (exp.get(k) <= RealDate.now() + env.timeShift) { store.delete(k); exp.delete(k); return false; }
      return true;
    };
    const api = {
      get: (k) => { if (env.cacheFails) throw new Error("cache down"); checkKey(k); return live(k) ? store.get(k) : null; },
      put: (k, v, ttl = 600) => {
        if (env.cacheFails) throw new Error("cache down");
        checkKey(k); checkVal(v);
        store.set(k, String(v)); exp.set(k, RealDate.now() + env.timeShift + ttl * 1000);
      },
      getAll: (keys) => { const out = {}; for (const k of keys) { const v = api.get(k); if (v !== null) out[k] = v; } return out; },
      putAll: (obj, ttl = 600) => {
        if (env.cacheFails) throw new Error("cache down");
        const entries = Object.entries(obj);
        for (const [k, v] of entries) { checkKey(k); checkVal(v); }
        for (const [k, v] of entries) api.put(k, v, ttl);
      },
      remove: (k) => { checkKey(k); store.delete(k); exp.delete(k); },
      removeAll: (keys) => { for (const k of keys) api.remove(k); },
    };
    return api;
  };
  const makeLock = (name, heldKey) => () => {
    let mine = false;
    return {
      tryLock: () => { if (env[heldKey]) return false; env[heldKey] = true; mine = true; env.locks[name]++; return true; },
      waitLock: () => { if (env[heldKey]) throw new Error("lock timeout"); env[heldKey] = true; mine = true; env.locks[name]++; },
      releaseLock: () => { if (mine) { env[heldKey] = false; mine = false; } },
    };
  };
  const context = vm.createContext({
    Date: FakeDate,
    Logger: { log() {} },
    console: { log: (m) => env.logs.push(String(m)), warn: (m) => env.logs.push(String(m)), error: (m) => env.logs.push(String(m)) },
    UrlFetchApp: {
      fetch: (url, opts) => { env.fetches.push({ url, opts }); return { getResponseCode: () => 200, getContentText: () => "{}" }; },
      // グループのメンバー（members.list）の偽物: env.groupMembers[グループ] = [{ email, type }]。無いグループは 404。
      fetchAll: (reqs) => reqs.map((r) => {
        env.fetches.push({ url: r.url, opts: r });
        const key = decodeURIComponent((/\/groups\/([^/]+)\/members/.exec(r.url) || [])[1] || "");
        const members = env.groupMembers[key];
        return members
          ? { getResponseCode: () => 200, getContentText: () => JSON.stringify({ members }) }
          : { getResponseCode: () => 404, getContentText: () => "{}" };
      }),
    },
    HtmlService: {
      XFrameOptionsMode: { ALLOWALL: "ALLOWALL" },
      // env.faviconReject(url) が true の URL は setFaviconUrl が例外。
      createHtmlOutputFromFile: () => makeHtmlOutput(env),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => { env.reads.script++; return env.props.has(k) ? env.props.get(k) : null; },
        getProperties: () => { env.reads.script++; return Object.fromEntries(env.props); },
        setProperty: (k, v) => env.props.set(k, String(v)),
        deleteProperty: (k) => env.props.delete(k),
      }),
      getUserProperties: () => ({
        getProperty: (k) => { env.reads.user++; return env.userProps.has(k) ? env.userProps.get(k) : null; },
        getProperties: () => { env.reads.user++; return Object.fromEntries(env.userProps); },
        setProperty: (k, v) => env.userProps.set(k, String(v)),
        deleteProperty: (k) => env.userProps.delete(k),
      }),
    },
    CacheService: {
      getScriptCache: () => makeCache(env.cache, env.cacheExp),
      getUserCache: () => makeCache(env.userCache, env.userCacheExp),
    },
    MailApp: {
      sendEmail: (msg) => { if (env.mailFails) throw new Error("mail quota"); env.mails.push(plain(msg)); },
    },
    Session: { getActiveUser: () => ({ getEmail: () => env.active }), getEffectiveUser: () => ({ getEmail: () => env.effective }) },
    // lockHeld / userLockHeld を true にすると、他の実行が持っている状態（tryLock が false・waitLock が例外）を再現できる。
    LockService: {
      getUserLock: makeLock("user", "userLockHeld"),
      getScriptLock: makeLock("script", "lockHeld"),
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: "SHA_256" },
      Charset: { UTF_8: "UTF_8" },
      computeDigest: (_alg, text) => Array.from(crypto.createHash("sha256").update(text, "utf8").digest(), (b) => (b > 127 ? b - 256 : b)),
      base64Encode: (bytes) => Buffer.from(bytes.map((b) => (b < 0 ? b + 256 : b))).toString("base64"),
      newBlob: (text) => ({ getBytes: () => Array.from(Buffer.from(text, "utf8")) }),
      getUuid: () => "uuid-" + env.nextId++,
      sleep: () => {},
      formatDate: (d, _tz, fmt) => {
        if (fmt === "M" && env.month !== null) return String(env.month);
        const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value]));
        if (fmt === "M") return String(Number(p.month));
        if (fmt === "HH:mm") return `${p.hour}:${p.minute}`;
        if (fmt === "M/d HH:mm") return `${Number(p.month)}/${Number(p.day)} ${p.hour}:${p.minute}`;
        const ymd = `${p.year}-${p.month}-${p.day}`;
        return fmt.includes("HH") ? `${ymd} ${p.hour}:${p.minute}:${p.second}` : ymd;
      },
    },
    SpreadsheetApp: {
      // sheetsByUrl に無い URL は env.ss。opened は開こうとした URL の記録（保存時に古いスプレッドシートへ触れていないことの確認用）。
      openByUrl: (url) => { env.opened.push(url); if (env.openFails) throw new Error("no access"); return env.sheetsByUrl[url] || env.ss; },
      create: () => { const ss = makeFakeSpreadsheet(); env.created.push(ss); if (!init.keepActiveOnCreate) env.ss = ss; ss.addSheet("Sheet1"); return ss; },
      getActiveSpreadsheet: () => (env.noActive ? null : env.ss),
      getUi: () => {
        const ui = {
          ButtonSet: { OK: "OK", OK_CANCEL: "OK_CANCEL" }, Button: { OK: "OK", CANCEL: "CANCEL" },
          createMenu: (name) => {
            const menu = { name, items: [] };
            const chain = { addItem: (label, fn) => { menu.items.push({ label, fn }); return chain; }, addSeparator: () => chain, addToUi: () => { env.ui.menus.push(menu); } };
            return chain;
          },
          alert: (title, message) => {
            env.ui.shown.push({ kind: "alert", title, message });
            const a = env.ui.answers.length ? env.ui.answers.shift() : "OK";
            return a === "CANCEL" ? "CANCEL" : "OK";
          },
          prompt: (title, message) => {
            env.ui.shown.push({ kind: "prompt", title, message });
            const a = env.ui.answers.length ? env.ui.answers.shift() : null;
            return { getSelectedButton: () => (a === null ? "CANCEL" : "OK"), getResponseText: () => (a === null ? "" : String(a)) };
          },
        };
        return ui;
      },
    },
    ScriptApp: {
      getScriptId: () => "script-id-123",
      getOAuthToken: () => "test-token",
      getProjectTriggers: () => env.triggers.filter((t) => t.owner === env.effective).map((t) => ({ _t: t, getHandlerFunction: () => t.handler })),
      deleteTrigger: (h) => { env.triggers.splice(env.triggers.indexOf(h._t), 1); },
      newTrigger: (handler) => {
        const t = { handler, owner: null, kind: null };
        const chain = {
          timeBased: () => chain, onMonthDay: (d) => { t.kind = "monthly" + d; return chain; }, atHour: (h) => { t.hour = h; return chain; }, inTimezone: (tz) => { t.tz = tz; return chain; }, after: () => { t.kind = "after"; return chain; },
          create: () => { t.owner = env.effective; t.id = env.nextId++; env.triggers.push(t); return t; },
        };
        return chain;
      },
    },
    AdminDirectory: {
      Groups: { list: () => ({ groups: env.groups }) },
      Users: {
        list: ({ pageToken }) => {
          const i = pageToken ? Number(String(pageToken).slice(1)) : 0;
          if (env.dirFailPage === i) throw new Error("directory boom");
          const users = env.pages[i] || [];
          return { users, nextPageToken: i + 1 < env.pages.length ? `p${i + 1}` : undefined };
        },
      },
    },
  });
  return { env, context };
}

function finish({ env, context }, files) {
  for (const f of files) vm.runInContext(fs.readFileSync(f, "utf8"), context, { filename: path.basename(f) });
  const call = (name, ...args) => plain(context[name](...args));
  return { env, context, call, set: (code) => vm.runInContext(code, context) };
}

/** ウェブアプリ（gas/*.gs）。 */
export function loadGas(init = {}) {
  return finish(makeContext(init), fs.readdirSync(gasDir).filter((n) => n.endsWith(".gs")).sort().map((n) => path.join(gasDir, n)));
}

/** 指定スプレッドシートに貼り付けるスクリプト（sheet/Code.gs）。作ったスプレッドシート（グループの出力）は env.created に入り、env.ss は変えない。 */
export function loadSheet(init = {}) {
  return finish(makeContext({ ...init, keepActiveOnCreate: true }), [path.join(sheetDir, "Code.gs")]);
}

export const gasFile = (name) => path.join(gasDir, name);
export const sheetFile = (name) => path.join(sheetDir, name);
