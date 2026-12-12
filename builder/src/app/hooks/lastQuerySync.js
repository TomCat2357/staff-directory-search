// 最後の検索語をサーバー（利用者ごとの UserProperties）へ保存する仕組み（React に依存しない）。
// 検索は入力のたびに走るので、入力が止まってから（delayMs 後に）最新の値だけを 1 回送る。
// 送信中に値が変わったら、終わってから最新の値をもう 1 回送る（同時に 2 本は送らない）。
// 保存に失敗しても検索は続けられるので、黙って諦める（次に値が変わったときにまた送る）。

export const LAST_QUERY_SAVE_DELAY_MS = 1500;

/**
 * @param {object} deps
 * @param {(query:string)=>Promise<unknown>} deps.save 保存の RPC
 * @param {string} [deps.initial] サーバーに今ある値（同じ値は送らない）
 * @param {number} [deps.delayMs]
 * @param {(fn:Function, ms:number)=>unknown} [deps.setTimer] / {(id:unknown)=>void} [deps.clearTimer]
 * @returns {{ set:(query:string)=>void, flush:()=>Promise<void> }}
 */
export function createLastQuerySaver({ save, initial = "", delayMs = LAST_QUERY_SAVE_DELAY_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let saved = initial; // サーバーにあるはずの値
  let wanted = initial; // 最新の値
  let timer = null;
  let sending = null;

  const send = () => {
    if (sending) return sending; // 終わったときに wanted を見て続きを送る
    if (wanted === saved) return Promise.resolve();
    const value = wanted;
    sending = Promise.resolve()
      .then(() => save(value))
      .then(() => { saved = value; }, () => { /* 失敗は諦める（saved は変えないので、次の変更でまた送る） */ })
      .then(() => {
        sending = null;
        if (wanted !== value) return send();
        return undefined;
      });
    return sending;
  };

  return {
    set(query) {
      wanted = String(query ?? "");
      if (timer !== null) clearTimer(timer);
      timer = setTimer(() => { timer = null; send(); }, delayMs);
    },
    /** 待たずに今すぐ送る（テスト用・画面を離れる前など）。 */
    flush() {
      if (timer !== null) { clearTimer(timer); timer = null; }
      return send();
    },
  };
}
