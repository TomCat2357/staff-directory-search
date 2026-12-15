/**
 * 開発用（!hasScriptRun() 環境）の擬似職員データ。検索はこのデータへの単純な部分一致（useStaffSearch.js）。
 * 表記ゆれ（カタカナ・半角カナ・全角数字の電話番号）の行を混ぜてある。純粋な静的データで、Date.now() や乱数は使わない。
 */

import { getLimits } from "../core/limits.js";

export const MOCK_STAFF = [
  { name: "田中 太郎", email: "tanaka.taro@city.example.jp", department: "総務局/総務課", title: "係長", phone: "000-000-2111", email2: "t.tanaka@city.example.jp" },
  { name: "タナカ ユキ", email: "tanaka.yuki@city.example.jp", department: "政策局/政策企画課", title: "主査", phone: "000-000-2222" },
  { name: "ﾀﾅｶ ｼﾞﾛｳ", email: "tanaka.jiro@city.example.jp", department: "建設局/道路課", title: "係員", phone: "000-000-2333" },
  { name: "佐藤 花子", email: "sato.hanako@city.example.jp", department: "市民局/市民生活課", title: "課長", phone: "０００−０００−２４４４" },
  { name: "佐藤 健一", email: "sato.kenichi@city.example.jp", department: "保健福祉局/保健所", title: "主任", phone: "000-000-2555" },
  { name: "鈴木 一郎", email: "suzuki.ichiro@city.example.jp", department: "財政局/財政課", title: "課長補佐", phone: "000-000-2666" },
  { name: "鈴木 美咲", email: "suzuki.misaki@city.example.jp", department: "環境局/環境政策課", title: "係員", phone: "000-000-2777" },
  { name: "高橋 直樹", email: "takahashi.naoki@city.example.jp", department: "総務局/人事課", title: "係長", phone: "000-000-2888", email2: "n.takahashi@city.example.jp" },
  { name: "高橋 由美子", email: "takahashi.yumiko@city.example.jp", department: "教育委員会/学校教育課", title: "主査", phone: "000-000-2999" },
  { name: "伊藤 誠", email: "ito.makoto@city.example.jp", department: "消防局/警防課", title: "部長", phone: "000-000-3000" },
  { name: "伊藤 恵子", email: "ito.keiko@city.example.jp", department: "総務局/総務課", title: "係員", phone: "000-000-3111" },
  { name: "渡辺 隆", email: "watanabe.takashi@city.example.jp", department: "政策局/政策企画課", title: "課長", phone: "000-000-3222" },
  { name: "渡辺 さくら", email: "watanabe.sakura@city.example.jp", department: "市民局/市民生活課", title: "主任", phone: "000-000-3333" },
  { name: "山本 修", email: "yamamoto.osamu@city.example.jp", department: "建設局/道路課", title: "課長", phone: "000-000-3444" },
  { name: "山本 香織", email: "yamamoto.kaori@city.example.jp", department: "保健福祉局/保健所", title: "係員", phone: "000-000-3555" },
  { name: "中村 大輔", email: "nakamura.daisuke@city.example.jp", department: "財政局/財政課", title: "主査", phone: "000-000-3666" },
  { name: "中村 麻衣", email: "nakamura.mai@city.example.jp", department: "環境局/環境政策課", title: "主任", phone: "000-000-3777" },
  { name: "小林 学", email: "kobayashi.manabu@city.example.jp", department: "総務局/人事課", title: "係員", phone: "000-000-3888" },
  { name: "小林 智子", email: "kobayashi.tomoko@city.example.jp", department: "教育委員会/学校教育課", title: "係長", phone: "000-000-3999" },
  { name: "加藤 敏之", email: "kato.toshiyuki@city.example.jp", department: "消防局/警防課", title: "課長補佐", phone: "000-000-4000" },
  { name: "吉田 博", email: "yoshida.hiroshi@city.example.jp", department: "政策局/政策企画課", title: "主任", phone: "000-000-4111" },
  { name: "山田 明美", email: "yamada.akemi@city.example.jp", department: "市民局/市民生活課", title: "係員", phone: "000-000-4222" },
  { name: "佐々木 淳", email: "sasaki.jun@city.example.jp", department: "建設局/道路課", title: "主査", phone: "000-000-4333" },
  { name: "山口 智美", email: "yamaguchi.tomomi@city.example.jp", department: "保健福祉局/保健所", title: "課長", phone: "000-000-4444" },
  { name: "松本 剛", email: "matsumoto.tsuyoshi@city.example.jp", department: "財政局/財政課", title: "係員", phone: "000-000-4555" },
  { name: "井上 勝", email: "inoue.masaru@city.example.jp", department: "環境局/環境政策課", title: "主任", phone: "000-000-4666" },
  { name: "木村 陽子", email: "kimura.yoko@city.example.jp", department: "総務局/総務課", title: "係長", phone: "000-000-4777", email2: "y.kimura@city.example.jp" },
  { name: "林 健太", email: "hayashi.kenta@city.example.jp", department: "教育委員会/学校教育課", title: "係員", phone: "000-000-4888" },
  { name: "斎藤 亮", email: "saito.ryo@city.example.jp", department: "消防局/警防課", title: "主査", phone: "000-000-4999" },
  { name: "清水 裕子", email: "shimizu.hiroko@city.example.jp", department: "政策局/政策企画課", title: "部長", phone: "000-000-5000" },
];

// shortcut: 開発用の単純な部分一致。本番の構文はサーバー（gas/searchEngine.gs）
/** 開発環境用の検索。応答の形は adbSearchStaff と同じ（先頭 maxRows 人の中を並べ替えて offset から limit 人）。 */
export async function mockSearchStaff(query, { offset = 0, limit, sort = null } = {}) {
  await new Promise((resolve) => setTimeout(resolve, 300)); // 「検索中…」を目視確認できるようにする
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  const hits = MOCK_STAFF.filter((row) => {
    const text = [row.name, row.email, row.email2, row.phone, row.department, row.title].join(" ").toLowerCase();
    return words.every((w) => text.includes(w));
  });
  const { maxRows } = getLimits();
  const head = hits.slice(0, maxRows).map((row, num) => ({ row, num }));
  if (sort && sort.key) {
    const sign = sort.dir === "desc" ? -1 : 1;
    head.sort((a, b) => sign * String(a.row[sort.key] ?? "").localeCompare(String(b.row[sort.key] ?? ""), "ja") || a.num - b.num);
  }
  const rows = head.slice(offset, offset + (limit ?? maxRows)).map((h) => h.row);
  return { ok: true, total: hits.length, available: head.length, offset, rows, updatedAt: "", generation: "mock" };
}
