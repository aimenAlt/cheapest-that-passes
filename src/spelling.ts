/** Helps with a misspelt name: " Did you mean "title"?", or nothing when no name comes close. */
export function didYouMean(word: string, names: readonly string[]): string {
  const bare = (s: string) => s.toLowerCase().replace(/[[\]_\s-]/g, '');
  const [best] = names
    .map((name) => ({ name, off: distance(bare(word), bare(name)) }))
    .sort((a, b) => a.off - b.off);
  const near = word.length < 4 ? 1 : Math.max(2, word.length / 3);
  return best && best.off <= near ? ` Did you mean "${best.name}"?` : '';
}

/** How many letters to add, drop, change or swap to get from one word to the other. */
function distance(a: string, b: string): number {
  // rows[i][j] is the distance between the first i letters of a and the first j of b.
  const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    const row = (rows[i] = [i]);
    const above = rows[i - 1]!;
    for (let j = 1; j <= b.length; j++) {
      const swapped = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1];
      row[j] = Math.min(
        above[j]! + 1,
        row[j - 1]! + 1,
        above[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
        swapped ? rows[i - 2]![j - 2]! + 1 : Infinity,
      );
    }
  }
  return rows[a.length]![b.length]!;
}
