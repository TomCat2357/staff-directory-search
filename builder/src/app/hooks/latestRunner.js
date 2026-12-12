// 非同期の処理を連番で管理し、新しい処理を始めたら古い処理の結果は捨てる仕組み（React に依存しない）。
// 検索は遅れて返ってくることがあるので、前の検索の結果で今の結果を上書きしないために使う。

export function createLatestRunner() {
  let seq = 0;
  return {
    /** task を実行し、これが最新の run のままなら onSettled({ ok:true, value }) か onSettled({ ok:false, error }) を呼ぶ。 */
    run(task, onSettled) {
      const id = ++seq;
      return Promise.resolve()
        .then(task)
        .then((value) => ({ ok: true, value }), (error) => ({ ok: false, error }))
        .then((result) => { if (id === seq) onSettled(result); });
    },
    /** 実行中の処理の結果を捨てる。 */
    cancel() { seq += 1; },
  };
}
