import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as report from '../src/report.ts';
import { askAll, results } from '../src/run.ts';
import { memoryStore } from '../src/store.ts';
import { table, wrap } from '../src/table.ts';
import type { Case, Job, Reply } from '../src/types.ts';
import { JOB, jobWith, says } from './helpers.ts';

async function result(more: Partial<Job> = {}) {
  const job = jobWith(more);
  const store = memoryStore();
  await askAll(job, { store, env: {}, maxDollars: 10 });
  return { job, result: results(job, store) };
}
/** The job with one model, which always gives this reply. */
const always = (reply: Reply, more: Partial<Job> = {}) =>
  result({
    providers: { fake: async () => reply },
    models: [{ model: 'fake:one', price: { input: 1, output: 1 } }],
    ...more,
  });

test('misses are in plain words and grouped, and unseen ones are only counted', async () => {
  const b = (JOB.cases as Case[])[1]!;
  const c = { ...b, id: 'c', input: 'dentist at 6', unseen: true };
  const { result: r } = await result({ repeat: 3, cases: [b, c] });
  assert.equal(
    report.misses(r.rows[1]!),
    '- b: "dentist at 5", 3 times\n  kind should be "event", but is "todo"\n- and 3 unseen',
  );
});

test('only the first misses are shown unless you ask for all', async () => {
  const cases = Array.from({ length: 5 }, (_, i) => ({
    input: `at ${i}`,
    expect: { kind: 'event' },
  }));
  const small = (await result({ cases })).result.rows[1]!;
  assert.match(report.misses(small, 3), /3: "at 2"[^]*and 2 more: --misses shows them all$/);
  assert.match(report.misses(small), /5: "at 4"/);
});

test('cut-off answers point at maxTokens, not at the model', async () => {
  const { result: r } = await always({ text: '{"ki', ending: 'cut off' }, { maxTokens: 50 });
  assert.match(report.notes(r.rows), /2 answers were cut off\. Raise "maxTokens" \(now 50\)/);
  assert.match(report.misses(r.rows[0]!), /the answer was cut off/);
});

test('an answer that is not JSON is shown', async () => {
  const { result: r } = await always({ text: 'Sure! It is a todo.', ending: 'done' });
  assert.match(report.misses(r.rows[0]!), /not JSON: "Sure! It is a todo\."/);
});

test('a missed "must" is named', async () => {
  const { result: r } = await result({ must: ['kind'] });
  assert.match(report.notes(r.rows), /fake:small: It got kind wrong, and you said/);
});

test('the last words are careful', async () => {
  const few = (await result()).result;
  assert.match(
    report.sentence(few),
    /^Cheapest that passes here: fake:big, .*With 2 cases .*too few/,
  );

  const many = Array.from({ length: 40 }, (_, i) => ({
    input: `milk ${i}`,
    expect: { kind: 'todo' },
  }));
  const sure = (await result({ cases: many, pass: 0.9 })).result;
  assert.doesNotMatch(report.sentence(sure), /luck/);

  const none = await always(says({ kind: 'todo' }));
  assert.match(
    report.sentence(none.result),
    /^No model passes\. The best was fake:one, with 1 of 2/,
  );

  const free = await always({ text: '{"kind":"todo"}', ending: 'done' }, { cases: many });
  assert.match(report.sentence(free.result), /pass, but their cost is unknown: fake:one/);

  const job = jobWith();
  assert.match(report.sentence(results(job, memoryStore())), /answered every case yet/);
});

test('a table becomes short lists where it does not fit', () => {
  const rows = [
    ['Model', 'Right', 'Long input'],
    ['a:one', '3 of 4', '-'],
  ];
  const wide =
    '| Model | Right  | Long input |\n| ----- | ------ | ---------- |\n| a:one | 3 of 4 | -          |';
  assert.equal(table(rows), wide);
  assert.equal(table(rows, wide.indexOf('\n')), wide);
  assert.equal(table(rows, 20), 'a:one\n  Right       3 of 4');
});

test('long lines break between words, under the text of their list mark', () => {
  assert.equal(wrap('- one two three\nfour', 9), '- one two\n  three\nfour');
  assert.equal(wrap('  indented words', 10), '  indented\n  words');
  assert.equal(wrap('a https://long.example/address b', 8), 'a\nhttps://long.example/address\nb');
  assert.equal(wrap('any  length'), 'any  length');
});

test('a fix that throws says what it threw', async () => {
  const apply = () => {
    throw new Error('no such field');
  };
  const { result: r } = await result({ fixes: [{ name: 'tidy', apply }] });
  assert.match(report.fixes(r.fixes), /tidy.*no: .*no such field/);
});

test('the code at the end has the price that only the job knows', async () => {
  const providers = { acme: { url: 'https://acme.example/v1' } };
  const { job, result: r } = await result();
  const codeFor = (model: Job['models'][number]) => {
    const [ready] = jobWith({ providers, models: [model] }).models;
    const [answered] = r.cheapest!.results;
    const call = { ...answered!.answer.call, model: ready! };
    const one = { ...answered!, answer: { ...answered!.answer, call } };
    return report.code({ ...r, cheapest: { ...r.cheapest!, results: [one] } }, job, 'job.ts');
  };
  const price = { input: 1, output: 4 };
  assert.match(codeFor({ model: 'acme:big', price }), /"price":\{"input":1,"output":4\}/);
  assert.match(codeFor('openai:gpt-6-luna'), /ask\("openai:gpt-6-luna"/);
  assert.match(codeFor('ollama:llama3.2'), /ask\("ollama:llama3\.2"/);
});

test('a range is never shown better than it is', async () => {
  const cases = Array.from({ length: 34 }, (_, i) => ({
    input: `m${i}`,
    expect: { kind: 'todo' },
  }));
  assert.match(report.rows((await result({ cases, pass: 0.9 })).result.rows), /\| 89 to 100%/);
});

test('copies of one case do not make the last words surer', async () => {
  const cases = Array.from({ length: 40 }, () => ({ input: 'milk', expect: { kind: 'todo' } }));
  assert.match(report.sentence((await result({ cases })).result), /too few to choose by/);
});

test('a rule of your own that stops is not blamed on the model', async () => {
  // deno-lint-ignore no-explicit-any
  const grade = { kind: (a: any) => a.length > 1 };
  const { result: r } = await always(says({ kind: null }), { grade });
  assert.match(report.misses(r.rows[0]!), /your rule for kind stopped with an error: /);
  assert.match(report.notes(r.rows), /rule of your own stopped with an error/);
});
