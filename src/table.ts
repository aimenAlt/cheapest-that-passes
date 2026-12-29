/** Lays out words for a screen of any width. */

/**
 * Text that is safe to print. A screen obeys some signs: they can wipe a line, move to another, or
 * turn letters round. Text from a job or a company could fake what you read that way.
 */
export const visible = (text: string): string =>
  text.replace(
    // deno-lint-ignore no-control-regex
    /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );

/** Breaks long lines between words. What follows a list mark stays under its text. */
export function wrap(text: string, width = Infinity): string {
  return text
    .split('\n')
    .map((line) => {
      const start = /^\s*(- |\d+\. )?/.exec(line)![0];
      const under = ' '.repeat(start.length);
      const out = [start];
      for (const word of line.slice(start.length).split(' ')) {
        const last = out.at(-1)!;
        const next = last.trim() && last !== start ? `${last} ${word}` : last + word;
        if (next.length > width && last.length > under.length) out.push(under + word);
        else out[out.length - 1] = next;
      }
      return out.join('\n');
    })
    .join('\n');
}

/**
 * A Markdown table, which also reads well in a terminal. Where it doesn't fit, each row becomes a
 * short list under its first cell.
 */
export function table(rows: string[][], width = Infinity): string {
  const [head = []] = rows;
  const widths = head.map((_, i) => Math.max(3, ...rows.map((r) => r[i]!.length)));
  const line = (r: string[]) => `| ${r.map((c, i) => c.padEnd(widths[i]!)).join(' | ')} |`;
  const lines = [line(head), line(widths.map((w) => '-'.repeat(w))), ...rows.slice(1).map(line)];
  if (lines[0]!.length <= width) return lines.join('\n');
  const names = Math.max(0, ...head.slice(1).map((h) => h.length));
  return rows
    .slice(1)
    .map(([first = '', ...cells]) =>
      [
        first,
        ...cells.flatMap((c, i) => {
          if (c === '-') return [];
          const name = head[i + 1]!;
          const beside = `  ${name.padEnd(names)}  ${c}`;
          return beside.length <= width ? beside : `  ${name}: ${c}`;
        }),
      ].join('\n'),
    )
    .join('\n\n');
}
