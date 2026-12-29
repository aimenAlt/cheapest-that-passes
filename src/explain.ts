/** Says in plain words what a job checks and what it doesn't. */
import { covers } from './grade.ts';
import { type Field, fieldsOf, schemaFields } from './fields.ts';
import type { ReadyJob } from './types.ts';

const LINES: [is: (f: Field) => boolean, line: (names: string) => string][] = [
  [(f) => f.how === 'exact', (n) => `Must be exactly what you wrote: ${n}`],
  [
    (f) => f.how === 'loose',
    (n) =>
      `Must be what you wrote, but capitals, spaces, end punctuation and "5" for 5 don't matter: ${n}`,
  ],
  [(f) => f.how === 'time', (n) => `Must be the same moment, in any time zone: ${n}`],
  [
    (f) => f.how === 'filled',
    (n) => `Must be filled in, whatever it says, and empty where you expect nothing: ${n}`,
  ],
  [(f) => f.how === 'own', (n) => `Judged by your own rule: ${n}`],
  [(f) => f.how === '$', (n) => `Judged by the $ rule in the case: ${n}`],
  [
    (f) => f.how === 'list',
    (n) => `Must hold the items you wrote, no more and no fewer, in any order: ${n}`,
  ],
];

/** What will be checked, a sentence a line. For the free preview. */
export function explain(job: ReadyJob): string[] {
  const all = job.cases.length;
  const unseen = job.cases.filter((c) => c.unseen).length;
  const need = (n: number) => Math.ceil(job.pass * n - 1e-9);
  const inCases = new Map<string, Set<string>>();
  const fields = job.cases.flatMap((c) => {
    const found = fieldsOf(c.expect, job).filter((f) => !f.part);
    for (const f of found) {
      const key = label(f);
      inCases.set(key, (inCases.get(key) ?? new Set()).add(c.id));
    }
    return found;
  });
  const names = (some: Field[]) =>
    [...new Set(some.map(label))]
      .map((l) =>
        inCases.get(l)!.size < all ? `${l} (in ${inCases.get(l)!.size} of ${all} cases)` : l,
      )
      .join(', ');

  const lines = LINES.flatMap(([is, line]) => {
    const some = fields.filter(is);
    return some.length ? [line(names(some))] : [];
  });
  const list = (title: string, some: string[]) =>
    some.length ? [`${title}: ${some.map((n) => (n === '*' ? 'every field' : n)).join(', ')}`] : [];
  // A list is not left out when "*" is ignored but one of its fields counts.
  const counts = (n: string) => fields.some((f) => f.how !== 'ignore' && covers(n, f.name));
  const ignored = new Set(fields.map((f) => f.name).filter((n) => n && !counts(n)));
  const written = new Set(fields.map((f) => f.name));
  // Only the top of what is left out: "address" and not also "address.city".
  const left = (job.schema ? schemaFields(job.schema) : []).filter((n) => !written.has(n));
  const top = (some: string[]) =>
    some.filter((n) => !some.some((other) => other !== n && covers(other, n)));
  return [
    `A model passes when ${need(all)} of ${all} cases are fully right.`,
    ...(unseen ? [`Of the ${unseen} unseen, ${need(unseen)} must be right too.`] : []),
    ...lines,
    ...list('May hold nothing you did not write', job.closed),
    ...list('One mistake here and the model fails', job.must),
    ...list('Not checked, as you asked', top([...ignored])),
    ...list('Not checked, because no case mentions it', top(left)),
    ...(job.want === 'json' && !job.closed.includes('*')
      ? ['Only what you wrote in "expect" is checked. Anything else in an answer is let through.']
      : []),
  ];
}

/** `$` rules are shown by name: "topic ($new)". */
const label = (f: Field): string =>
  (f.name || 'the answer') + (f.how === '$' ? ` (${f.operators!.join(' and ')})` : '');
