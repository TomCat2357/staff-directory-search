// 名簿シート（職員情報）の形式のダミーデータを CSV で書き出す。Google スプレッドシートへインポートして負荷確認などに使う。
// 使い方: node scripts/genDummyStaff.js [件数=10000] [出力先=dummy-staff.csv]
// 書式は貼り付けるスクリプト（sheet/Code.gs）の書き出し関数で作り、ウェブアプリ側（gas/*.gs）の読み取りで読み戻して確かめる。
import fs from "node:fs";
import assert from "node:assert/strict";
import { loadGas, loadSheet } from "../src/services/gasHarness.js";

const COUNT = Number(process.argv[2] || 10000);
const OUT = process.argv[3] || "dummy-staff.csv";

// 乱数は固定シード（何度作っても同じ内容）
let seed = 20261212;
const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
const pick = (a) => a[Math.floor(rand() * a.length)];

const FAMILY = [["佐藤", "sato"], ["鈴木", "suzuki"], ["高橋", "takahashi"], ["田中", "tanaka"], ["伊藤", "ito"], ["渡辺", "watanabe"], ["山本", "yamamoto"], ["中村", "nakamura"], ["小林", "kobayashi"], ["加藤", "kato"], ["吉田", "yoshida"], ["山田", "yamada"], ["佐々木", "sasaki"], ["山口", "yamaguchi"], ["松本", "matsumoto"], ["井上", "inoue"], ["木村", "kimura"], ["林", "hayashi"], ["斎藤", "saito"], ["清水", "shimizu"], ["山崎", "yamazaki"], ["森", "mori"], ["池田", "ikeda"], ["橋本", "hashimoto"], ["阿部", "abe"], ["石川", "ishikawa"], ["山下", "yamashita"], ["中島", "nakajima"], ["石井", "ishii"], ["小川", "ogawa"], ["前田", "maeda"], ["岡田", "okada"], ["長谷川", "hasegawa"], ["藤田", "fujita"], ["後藤", "goto"], ["近藤", "kondo"], ["村上", "murakami"], ["遠藤", "endo"], ["青木", "aoki"], ["坂本", "sakamoto"]];
const GIVEN = [["太郎", "taro"], ["一郎", "ichiro"], ["健一", "kenichi"], ["直樹", "naoki"], ["誠", "makoto"], ["隆", "takashi"], ["修", "osamu"], ["大輔", "daisuke"], ["学", "manabu"], ["博", "hiroshi"], ["淳", "jun"], ["剛", "tsuyoshi"], ["勝", "masaru"], ["健太", "kenta"], ["亮", "ryo"], ["翔太", "shota"], ["拓也", "takuya"], ["和也", "kazuya"], ["悠斗", "yuto"], ["蓮", "ren"], ["花子", "hanako"], ["美咲", "misaki"], ["由美子", "yumiko"], ["恵子", "keiko"], ["さくら", "sakura"], ["香織", "kaori"], ["麻衣", "mai"], ["智子", "tomoko"], ["明美", "akemi"], ["智美", "tomomi"], ["陽子", "yoko"], ["裕子", "hiroko"], ["愛", "ai"], ["結衣", "yui"], ["彩", "aya"], ["真由美", "mayumi"], ["奈々", "nana"], ["千尋", "chihiro"], ["葵", "aoi"], ["美穂", "miho"]];
const DEPTS = {
  総務局: ["総務課", "人事課", "法務課", "情報システム課"], 政策局: ["政策企画課", "広報課", "統計課"], 財政局: ["財政課", "税務課", "契約課"],
  市民局: ["市民生活課", "戸籍住民課", "地域振興課"], 保健福祉局: ["保健所", "福祉総務課", "介護保険課", "子育て支援課"], 環境局: ["環境政策課", "清掃課"],
  建設局: ["道路課", "河川課", "都市計画課", "建築指導課"], 経済局: ["産業振興課", "観光課"], 教育委員会: ["学校教育課", "生涯学習課", "教育総務課"], 消防局: ["警防課", "予防課", "消防総務課"],
};
const DEPT_LIST = Object.entries(DEPTS).flatMap(([k, cs]) => cs.map((c) => `${k}/${c}`));
// 下の役職ほど人数が多い
const TITLES = ["係員", "係員", "係員", "係員", "主任", "主任", "主査", "主査", "係長", "係長", "課長補佐", "課長", "部長", ""];
const toWide = (s) => s.replace(/[0-9-]/g, (c) => (c === "-" ? "−" : String.fromCharCode(c.charCodeAt(0) + 0xfee0)));

const used = new Set();
const rows = [];
for (let i = 0; i < COUNT; i++) {
  const [fk, fr] = pick(FAMILY);
  const [gk, gr] = pick(GIVEN);
  const base = `${gr}.${fr}`;
  let local = base;
  for (let n = 2; used.has(local); n++) local = `${base}${n}`;
  used.add(local);
  const email = `${local}@city.example.jp`;
  const email2 = rand() < 0.1 ? `${gr[0]}.${fr}${i}@city.example.jp` : "";
  let phone = `000-${String(100 + Math.floor(rand() * 900))}-${String(Math.floor(rand() * 10000)).padStart(4, "0")}`;
  if (rand() < 0.02) phone = toWide(phone); // 表記ゆれ（全角の電話番号）を少し混ぜる
  rows.push({
    family: fk, given: gk, name: `${fk}　${gk}`, email, email2, phone,
    department: pick(DEPT_LIST), title: pick(TITLES), emails: email2 ? [email, email2] : [email],
  });
}

const writer = loadSheet({});
const grid = writer.call("AdbSheetHeaderRows_", "2026-04-01 09:00:00").concat(writer.call("AdbStaffRowsToGrid_", rows));
grid[0][3] = "2026-04-01T00:00:10.000Z";

// 読み戻し確認: ウェブアプリの読み取りで元の行に戻ること・アドレスが重複しないこと
const g = loadGas({ props: { ADB_SHARED_SHEET_URL: "https://docs.google.com/spreadsheets/d/dummy/edit" }, active: "user@city.example.jp" });
g.env.ss.addSheet("職員情報", grid);
const back = g.call("AdbReadAllSheetRows_", g.call("AdbSheetConfig_")).rows;
assert.equal(back.length, COUNT);
assert.deepEqual(back, rows);
assert.equal(new Set(rows.map((r) => r.email)).size, COUNT);

const csvCell = (v) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
fs.writeFileSync(OUT, "﻿" + grid.map((r) => r.map((v) => csvCell(String(v))).join(",")).join("\r\n") + "\r\n");
console.log(`${COUNT} 件を ${OUT} に書き出しました（読み戻し確認 OK）`);
