/** Finds which item of an answer belongs to which expected item. -1 means that it has none. */

/** In any order: the pairing with the highest total (the Hungarian method). */
export function pairAnyOrder(score: number[][], columns: number): number[] {
  const n = score.length;
  const m = Math.max(columns, n);
  const cost = (i: number, j: number) => 1 - (score[i - 1]?.[j - 1] ?? 0);
  const u = new Array<number>(n + 1).fill(0);
  const v = new Array<number>(m + 1).fill(0);
  const rowOf = new Array<number>(m + 1).fill(0);
  const back = new Array<number>(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    rowOf[0] = i;
    let j = 0;
    const least = new Array<number>(m + 1).fill(Infinity);
    const used = new Array<boolean>(m + 1).fill(false);
    do {
      used[j] = true;
      const row = rowOf[j]!;
      let step = Infinity;
      let next = 0;
      for (let k = 1; k <= m; k++) {
        if (used[k]) continue;
        const reduced = cost(row, k) - u[row]! - v[k]!;
        if (reduced < least[k]!) {
          least[k] = reduced;
          back[k] = j;
        }
        if (least[k]! < step) {
          step = least[k]!;
          next = k;
        }
      }
      for (let k = 0; k <= m; k++) {
        if (used[k]) {
          u[rowOf[k]!]! += step;
          v[k]! -= step;
        } else least[k]! -= step;
      }
      j = next;
    } while (rowOf[j] !== 0);
    while (j) {
      rowOf[j] = rowOf[back[j]!]!;
      j = back[j]!;
    }
  }
  const out = new Array<number>(n).fill(-1);
  for (let j = 1; j <= m; j++) if (rowOf[j] && j <= columns) out[rowOf[j]! - 1] = j - 1;
  return out;
}

/** In the same order: the best way to line two lists up, leaving gaps where that is better. */
export function pairInOrder(score: number[][], columns: number): number[] {
  const n = score.length;
  // best[i][j] is the highest total for what comes after the first i and the first j.
  const best = Array.from({ length: n + 1 }, () => new Array<number>(columns + 1).fill(0));
  const together = (i: number, j: number) => score[i]![j]! + best[i + 1]![j + 1]!;
  for (let i = n - 1; i >= 0; i--)
    for (let j = columns - 1; j >= 0; j--)
      best[i]![j] = Math.max(together(i, j), best[i + 1]![j]!, best[i]![j + 1]!);
  const out = new Array<number>(n).fill(-1);
  for (let i = 0, j = 0; i < n && j < columns;)
    if (best[i]![j] === together(i, j)) out[i++] = j++;
    else if (best[i]![j] === best[i + 1]![j]) i++;
    else j++;
  return out;
}
