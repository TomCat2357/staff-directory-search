// 1 つの検索語について、サーバーから受け取ったページ（行）を覚えておく入れ物（React に依存しない）。
// サーバーは「先頭 maxRows 人（並べ替えがあればその中を並べ替えた順）」の offset から limit 人だけを返し、返した人だけを数える。
// 受け取った行を位置ごとに覚え、表示するページで足りない範囲だけを取りに行く（戻ったときに取り直さない）。
// 並べ替えが違えば並びも違うので、並べ替えごとに別に覚える。名簿の世代（generation）が変われば番号が振り直されたので全部捨てる。

/** 並べ替えの指定 { key, dir } の印。並べ替えなしは ""。 */
export const sortKeyOf = (sort) => (sort && sort.key ? `${sort.key}:${sort.dir}` : "");

export function createPageCache() {
  let info = null; // { total, available }
  let generation = null;
  let slots = new Map(); // sortKey → 行の配列（欠けは undefined）

  const slotsOf = (sortKey) => {
    if (!slots.has(sortKey)) slots.set(sortKey, []);
    return slots.get(sortKey);
  };

  return {
    reset() {
      info = null;
      generation = null;
      slots = new Map();
    },
    /** 見られる件数 { total, available }。まだ受け取っていなければ null。 */
    info() {
      return info;
    },
    /**
     * offset から size 件を表示するのに足りない範囲 { offset, limit }（最初の欠けから最後の欠けまで）。足りていれば null。
     * 見られる人数（available）より後は取らない。まだ何も受け取っていなければページ全体。
     */
    missingRange(sortKey, offset, size) {
      if (!info) return { offset, limit: size };
      const end = Math.min(offset + size, info.available);
      const list = slotsOf(sortKey);
      let first = -1;
      let last = -1;
      for (let i = offset; i < end; i++) {
        if (list[i] !== undefined) continue;
        if (first < 0) first = i;
        last = i;
      }
      return first < 0 ? null : { offset: first, limit: last - first + 1 };
    },
    /** サーバーの応答 { total, available, offset, rows, generation } を覚える。 */
    store(sortKey, response) {
      if (generation !== null && response.generation !== generation) slots = new Map();
      generation = response.generation ?? null;
      info = { total: response.total ?? 0, available: response.available ?? 0 };
      const list = slotsOf(sortKey);
      (response.rows || []).forEach((row, k) => { list[(response.offset ?? 0) + k] = row; });
    },
    /** offset から size 件の、受け取り済みの行。 */
    rowsFor(sortKey, offset, size) {
      const end = info ? Math.min(offset + size, info.available) : offset;
      return slotsOf(sortKey).slice(offset, end).filter((row) => row !== undefined);
    },
    /** 受け取った全員（並べ替えをまたいで、メールアドレスで重複なし）。選択・コピーに使う。 */
    allRows() {
      const byEmail = new Map();
      for (const list of slots.values()) for (const row of list) if (row && !byEmail.has(row.email)) byEmail.set(row.email, row);
      return [...byEmail.values()];
    },
  };
}
