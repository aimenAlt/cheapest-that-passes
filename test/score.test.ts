import assert from 'node:assert/strict';
import { test } from 'node:test';

import { rows, sentence } from '../src/report.ts';
import { askAll, results } from '../src/run.ts';
import { range } from '../src/score.ts';
import { memoryStore } from '../src/store.ts';
import type { Case, Fix, Job, Reply, RunResult } from '../src/types.ts';
import { JOB, jobWith, says } from './helpers.ts';

const scored = async (more: Partial<Job> = {}): Promise<RunResult> => {
  const job = jobWith(more);
  const store = memoryStore();
  await askAll(job, { store, env: {}, maxDollars: 10 });
  return results(job, store);
};
const [a, b] = JOB.cases as [Case, Case];
const eventAt: Fix = {
  name: 'a time makes it an event',
  apply: (answer, input) => (/at \d/.test(input) ? { ...answer, kind: 'event' } : answer),
};

test('the cheapest model that passes, before and after a fix', async () => {
  const { rows, cheapest } = await scored();
  assert.deepEqual(
    rows.map((r) => [r.right, r.verdict]),
    [
      [2, 'maybe luck'],
      [1, 'no'],
    ],
  );
  assert.equal(Math.round(rows[1]!.dollarsPer1000! * 1e6), 1e5);
  assert.equal(cheapest?.model, 'fake:big');
  assert.equal((await scored({ fixes: [eventAt] })).cheapest?.model, 'fake:small');
});

test('a fix that breaks a right answer is left out, however much it helps', async () => {
  const everything: Fix = { name: 'all events', apply: () => ({ kind: 'event' }) };
  const nothing: Fix = { name: 'nothing', apply: (x) => x };
  const { fixes } = await scored({ fixes: [everything, nothing, eventAt] });
  assert.deepEqual(
    fixes.map((r) => [r.helped.length, r.broke.length, r.kept]),
    [
      [1, 2, false],
      [0, 0, false],
      [1, 0, true],
    ],
  );
});

test('unseen cases are scored apart, and have to pass too', async () => {
  const { rows } = await scored({ pass: 0.5, cases: [a, { ...b, unseen: true }] });
  assert.deepEqual(
    rows.map((r) => [r.unseen, r.verdict]),
    [
      [{ right: 1, of: 1 }, 'maybe luck'],
      [{ right: 0, of: 1 }, 'no'],
    ],
  );
});

test('half a run never passes', async () => {
  const store = memoryStore();
  await askAll(jobWith({ cases: [a] }), { store, env: {}, maxDollars: 10 });
  assert.ok(results(jobWith(), store).rows.every((r) => r.verdict === 'not finished'));
});

test('the range is the one in the plan', () => {
  const percent = range(9, 10).map((r) => Math.round(r * 100));
  assert.deepEqual(percent, [60, 98]);
});

/** One model that gets the first `right` of `of` cases right. */
const luck = async (right: number, of: number, more: Partial<Job> = {}) => {
  const { rows } = await scored({
    pass: 0.9,
    providers: { me: async (q) => says(Number(q.input) < right) },
    models: [{ model: 'me:x', price: { input: 1, output: 1 } }],
    cases: Array.from({ length: of }, (_, i) => ({ input: String(i), expect: true })),
    ...more,
  });
  return rows[0]!;
};

test('10 of 10 could be luck at a 90% bar, and 35 of 35 is clear', async () => {
  assert.equal((await luck(10, 10)).verdict, 'maybe luck');
  assert.equal((await luck(34, 34)).verdict, 'maybe luck');
  assert.equal((await luck(35, 35)).verdict, 'clear');
  assert.equal((await luck(9, 10)).verdict, 'maybe luck');
  assert.equal((await luck(8, 10)).verdict, 'no');
});

test('asking again, or writing a case twice, does not make a result surer', async () => {
  const once = await luck(10, 10);
  const often = await luck(10, 10, { repeat: 5 });
  assert.deepEqual([often.cases, often.range, often.verdict], [10, once.range, 'maybe luck']);
  const same = Array.from({ length: 40 }, () => ({ input: '0', expect: true }));
  const copies = await luck(1, 1, { cases: same });
  assert.deepEqual([copies.cases, copies.range], [40, range(1, 1)]);
  assert.equal(copies.verdict, 'maybe luck');
});

test('under 20 different cases there is a warning', async () => {
  const many = (of: number) =>
    scored({
      cases: Array.from({ length: of }, (_, i) => ({ ...a, id: `${i}`, input: `buy ${i}` })),
    });
  assert.equal((await many(19)).tooFew, true);
  assert.equal((await many(20)).tooFew, undefined);
});

test('a case that is right only sometimes is not right', async () => {
  let n = 0;
  const flip: Job['providers'] = { me: async () => says(n++ % 2 === 0) };
  const row = await luck(1, 1, { repeat: 2, providers: flip });
  assert.deepEqual([row.right, row.unsteady, row.verdict], [0, 1, 'no']);
});

test('cut off, refused, not JSON and failed are counted apart, and earn nothing', async () => {
  const replies: Reply[] = [
    says({ a: 1 }),
    says({ a: 1 }, { ending: 'cut off' }),
    says({ a: 1 }, { ending: 'refused' }),
    says({ a: 1 }, { text: 'yes' }),
    says({ a: 1 }, { ending: 'failed' }),
  ];
  const row = await luck(0, 5, {
    providers: { me: async (q) => replies[Number(q.input)]! },
    cases: replies.map((_, i) => ({ input: `${i}`, expect: { a: 1 } })),
  });
  assert.deepEqual(row.noAnswer, { cutOff: 1, refused: 1, notJson: 1, failed: 1 });
  assert.deepEqual([row.right, row.cases, row.fields.get('a')], [1, 5, { right: 1, of: 1 }]);
});

test('a fix that only an unseen case needs is not kept', async () => {
  const { fixes, rows } = await scored({ fixes: [eventAt], cases: [a, { ...b, unseen: true }] });
  assert.deepEqual([fixes[0]!.kept, fixes[0]!.helped.length], [false, 0]);
  assert.equal(rows[1]!.unseen!.right, 0);
});

test('a fix that throws is left out and says why; on an unseen case it counts as wrong', async () => {
  const throwing = (when: RegExp): Fix => ({
    name: 'throws',
    apply(answer, input) {
      if (when.test(input)) throw new Error('no such field');
      return eventAt.apply(answer, input);
    },
  });
  const [report] = (await scored({ fixes: [throwing(/milk/)] })).fixes;
  assert.equal(report!.kept, false);
  assert.match(report!.error!, /throws.*no such field/);
  const cases = [a, b, { input: 'later', expect: { kind: 'todo' }, unseen: true }];
  const { rows } = await scored({ fixes: [throwing(/later/)], cases });
  assert.deepEqual(rows[1]!.unseen, { right: 0, of: 1 });
  assert.match(rows[1]!.results[2]!.checks[0]!.why!, /no such field/);
});

test('one mistake in a must field is enough', async () => {
  const row = await luck(9, 10, {
    must: ['action'],
    providers: { me: async (q) => says({ action: q.input === '9' ? 'delete' : 'keep' }) },
    cases: Array.from({ length: 10 }, (_, i) => ({ input: `${i}`, expect: { action: 'keep' } })),
  });
  assert.deepEqual([row.right, row.verdict, row.mustMissed], [9, 'no', ['action']]);
});

test('two fixes that only work together are both kept', async () => {
  const set = (name: string, more: object): Fix => ({
    name,
    apply: (answer) => ({ ...answer, ...more }),
  });
  const { fixes, rows } = await scored({
    providers: { me: async () => says({ team: 'TECH', urgent: 'no' }) },
    models: [{ model: 'me:x', price: { input: 1, output: 1 } }],
    cases: ['a', 'b'].map((input) => ({ input, expect: { team: 'tech', urgent: false } })),
    fixes: [
      set('team', { team: 'tech' }),
      set('other', { x: 1 }),
      set('urgent', { urgent: false }),
    ],
  });
  assert.deepEqual(
    fixes.map((f) => [f.helped.length, f.kept]),
    [
      [0, true],
      [0, false],
      [2, true],
    ],
  );
  assert.equal(rows[0]!.right, 2);
});

test('what an unseen case got wrong is not told, by field or by must', async () => {
  const { rows } = await scored({
    must: ['kind', 'secret'],
    pass: 0.1,
    providers: { me: async () => says({ kind: 'todo' }) },
    models: [{ model: 'me:x', price: { input: 1, output: 1 } }],
    cases: [a, { input: 'later', expect: { kind: 'todo', secret: 1 }, unseen: true }],
  });
  const [row] = rows;
  assert.deepEqual([...row!.fields.keys()], ['kind']);
  assert.deepEqual([row!.mustMissed, row!.unseenMust, row!.verdict], [[], true, 'no']);
});

test('the note on must names the field you named', async () => {
  const { rows } = await scored({
    must: ['items[].kind'],
    pass: 0.5,
    providers: { me: async () => says({ items: [] }) },
    models: [{ model: 'me:x', price: { input: 1, output: 1 } }],
    cases: [{ input: 'x', expect: { items: [{ kind: 'todo', title: 'y' }] } }],
  });
  assert.deepEqual(rows[0]!.mustMissed, ['items[].kind']);
});

/** Models that get this many of 10 cases right, at this price. */
const race = (models: Record<string, [right: number, price: number]>, more: Partial<Job> = {}) =>
  scored({
    pass: 0.8,
    providers: { me: async (q) => says(Number(q.input) < models[q.model]![0]) },
    models: Object.entries(models).map(([m, [, p]]) => ({
      model: `me:${m}`,
      price: { input: p, output: p },
    })),
    cases: Array.from({ length: 10 }, (_, i) => ({ input: `${i}`, expect: true })),
    ...more,
  });

test('at equal cost the one with more right answers wins, and the tie is said', async () => {
  const result = await race({ a: [8, 1], b: [10, 1], c: [9, 1], d: [10, 2] });
  assert.equal(result.cheapest?.model, 'me:b');
  assert.match(sentence(result), /me:a \(8 of 10 right\).*me:c \(9 of 10 right\).*cost the same/);
  assert.equal(rows(result.rows).match(/\(tie\)/g)!.length, 3);
  const alone = await race({ a: [8, 1], b: [10, 2] });
  assert.equal(alone.cheapest?.model, 'me:a');
  assert.doesNotMatch(sentence(alone) + rows(alone.rows), /tie|cost the same/);
});

test('free models tie too', async () => {
  const free = async (q: { model: string; input: string }) =>
    says({ a: q.model === 'good' || q.input === 'b' }, { dollars: 0 });
  const result = await scored({
    pass: 0.1,
    providers: { me: free },
    models: ['me:bad', 'me:good'],
    cases: [
      { input: 'a', expect: { a: true } },
      { input: 'b', expect: { a: true } },
    ],
  });
  assert.equal(result.cheapest?.model, 'me:good');
});

test('a fix that only a cheaper model needs, and that breaks another, is named', async () => {
  // The cheap one turns yes and no round. The dear one doesn't.
  const turned = async (q: { model: string; input: string }) =>
    says({ a: (q.input === 'yes') === (q.model === 'dear') });
  const result = await scored({
    pass: 1,
    providers: { me: turned },
    models: [
      { model: 'me:dear', price: { input: 10, output: 10 } },
      { model: 'me:cheap', price: { input: 1, output: 1 } },
    ],
    cases: ['yes', 'no'].map((input) => ({ input, expect: { a: input === 'yes' } })),
    fixes: [{ name: 'turn it round', apply: ({ a }) => ({ a: !a }) }],
  });
  assert.equal(result.cheapest?.model, 'me:dear');
  assert.equal(result.fixes[0]!.kept, false);
  assert.deepEqual(
    result.onItsOwn?.map((o) => [o.model, o.fixes]),
    [['me:cheap', ['turn it round']]],
  );
  assert.match(sentence(result), /me:cheap would pass.*"turn it round".*breaks.*another model/);
});
