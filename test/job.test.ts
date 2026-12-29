import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { explain } from '../src/explain.ts';
import { load, ready } from '../src/job.ts';
import { fits } from '../src/grade.ts';
import { callsFor } from '../src/run.ts';
import type { Case, Job, Json } from '../src/types.ts';
import { SetupError } from '../src/errors.ts';
import { JOB, jobWith } from './helpers.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

test('every example loads, and asks every model every case', async () => {
  for (const name of ['support-emails', 'product-reviews', 'choose-an-action']) {
    const job = await load(`${root}examples/${name}/job.ts`);
    assert.equal(callsFor(job).length, job.models.length * job.cases.length * job.repeat);
    assert.ok(
      job.cases.some((c) => c.unseen),
      'some cases are kept unseen',
    );
  }
});

test('the job.json in the README works, and its models have a price', () => {
  const block = /```json job\.json\n(\{\n {2}"instructions"[^]*?)```/.exec(
    readFileSync(`${root}README.md`, 'utf8'),
  )!;
  const job = ready(JSON.parse(block[1]!) as Job);
  assert.ok(job.models.every((m) => m.price));
});

test('mistakes in the files are named before anything is asked', () => {
  const [a] = JOB.cases as Case[];
  const bad = (more: Partial<Job>) => () => jobWith(more);
  assert.throws(bad({ models: [] }), /at least one model.*"openai:.*\.env.*init again/);
  assert.throws(bad({ models: ['opnai:gpt-6-luna'] }), /Did you mean "openai"/);
  assert.throws(bad({ cases: [a!, a!] }), /[Tt]wo.*called "a"/);
  assert.throws(bad({ cases: [{ input: 'x', expect: { $eny: true } }] }), /\$eny/);
  assert.throws(bad({ cases: [a!], grade: { kind: 'ignore' } }), /[Nn]othing in.* "a" is graded/);
  assert.throws(bad({ cases: [{ ...a!, wrong: [{ kind: 'todo' }] }] }), /should be wrong/);
});

test('an unseen case can not be one that is also seen', () => {
  const [a] = JOB.cases as Case[];
  const twin = { ...a!, id: 'twin', unseen: true };
  assert.throws(() => jobWith({ cases: [a!, twin] }), /"twin" is marked unseen.*same input as "a"/);
  jobWith({ cases: [{ ...a!, unseen: true }, twin] });
});

/** A job with one case that expects this. */
const expecting = (expect: Json, more: Partial<Job> = {}, wrong: Json[] = []) =>
  jobWith({ cases: [{ id: 'a', input: 'x', expect, wrong }], ...more });

test('a misspelt name says which one was meant', () => {
  const title = { items: [{ title: 'x', kind: 'todo' }] };
  const says = (what: () => unknown, message: RegExp) => assert.throws(what, message);
  says(
    () => expecting(title, { grade: { 'items[].tilte': 'ignore' } }),
    /"items\[\]\.tilte" under "grade" .*Did you mean "items\[\]\.title"\?/,
  );
  says(() => expecting(title, { must: ['items.kind'] }), /"must".*Did you mean "items\[\]\.kind"/);
  says(() => expecting(title, { closed: ['itmes'] }), /"closed".*Did you mean "items"/);
  says(() => expecting({ a: 1 }, { grade: { a: 'losse' as 'loose' } }), /Did you mean "loose"/);
  says(() => expecting({ a: 1 }, { max_tokens: 5 } as object), /Did you mean "maxTokens"/);
  says(() => jobWith({ cases: [{ input: 'x', expected: 1 } as never] }), /Did you mean "expect"/);
  says(() => expecting({ a: { $hsa: 'x' } }), /Case "a".*\$hsa at a.*Did you mean "\$has"/);
});

test('a bad value is an error that shows a good one', () => {
  const bad: [Json, RegExp][] = [
    [{ a: { $near: [10] } }, /\$near at a should be .*\[10, 0\.5\]/],
    [{ a: { $near: [10, -1] } }, /\$near/],
    [{ a: { $any: false } }, /"\$none": true/],
    [{ a: { $oneOf: 'red' } }, /\$oneOf at a should be a list/],
    [{ a: { $oneOf: [{ $none: true }, { $hass: 'x' }] } }, /\$hass/],
    [{ l: { $includes: [{ b: { $has: 5 } }] } }, /\$has at l\[0\]\.b/],
    [{ a: 1, args: {} }, /"args": \{\} checks nothing.*"closed": \["args"\]/],
    [{ a: Number.NaN }, /a should be plain JSON/],
    [{ a: new Date(0) as never }, /a should be plain JSON.*Date/],
  ];
  for (const [expect, message] of bad) assert.throws(() => expecting(expect), message);
  const settings: [object, RegExp][] = [
    [{ pass: 90 }, /"pass".*0\.9 for 9 of 10/],
    [{ repeat: 0 }, /"repeat"/],
    [{ maxTokens: '5' }, /"maxTokens"/],
    [{ models: [{ model: 'fake:x', thinking: 'hard' }] }, /"thinking" of fake:x.*off, low/],
    [{ models: [{ model: 'fake:x', price: { input: 1 } }] }, /"price" of fake:x/],
    [{ grade: { a: 'time' } }, /a has the rule "time", but 1 is not a time/],
    [{ grade: { a: () => {} } }, /should return true/],
    [{ must: ['a'], grade: { '*': 'ignore', b: 'exact' } }, /"a" is under "must", but/],
    [{ closed: ['a'] }, /"a" is under "closed", but it is not an object/],
  ];
  for (const [more, message] of settings)
    assert.throws(() => expecting({ a: 1, b: 2 }, more), message);
});

test('a choice that checks nothing would let anything pass', () => {
  const either: Json = { $oneOf: [{ title: 'x' }, { kind: 'todo' }] };
  assert.throws(() => expecting(either, { grade: { title: 'ignore' } }), /checks nothing/);
});

test('a wrong answer that passes says what to change', () => {
  const says = (expect: Json, wrong: Json, more: Partial<Job>, message: RegExp) =>
    assert.throws(() => expecting(expect, more, [wrong]), message);
  says({ c: { x: 1 } }, { c: { x: 1, y: 2 } }, {}, /has c\.y.*"closed": \["c"\]/);
  says({ x: 1 }, { x: 1, y: 2 }, {}, /"closed": \["\*"\]/);
  says({ b: { $not: 'Nike' } }, { b: 'nike' }, {}, /"b": "loose"/);
  says({ t: 'x' }, { t: 'y' }, { grade: { t: 'filled' } }, /stricter rule/);
  // With the changes it is accepted.
  expecting({ c: { x: 1 } }, { closed: ['c'] }, [{ c: { x: 1, y: 2 } }]);
  expecting({ b: { $not: 'Nike' } }, { grade: { b: 'loose' } }, [{ b: 'nike' }]);
});

test('a field that only the schema knows can be ignored, and nothing else', () => {
  const schema = { type: 'object', properties: { a: {}, note: {} } };
  expecting({ a: 1 }, { schema, grade: { note: 'ignore' } });
  assert.throws(() => expecting({ a: 1 }, { schema, grade: { note: 'filled' } }), /Write it in/);
});

test('answers that are plain text are asked for as text and compared loosely', () => {
  const job = expecting('reschedule');
  assert.equal(job.want, 'text');
  assert.ok(fits('reschedule', 'Reschedule.', job));
  assert.equal(expecting({ $oneOf: ['yes', 'no'] }).want, 'text');
  assert.equal(expecting({ $any: true }).want, 'json');
  assert.equal(expecting('x', { schema: { type: 'string' } }).want, 'json');
  assert.ok(
    !fits('reschedule', 'Reschedule', expecting('reschedule', { grade: { '*': 'exact' } })),
  );
});

test('an input is text or any JSON', () => {
  const input = { text: 'Learn to bake', topics: ['Work'] };
  const [c] = jobWith({ cases: [{ input, expect: { a: 1 } }] }).cases;
  assert.equal(c!.text, JSON.stringify(input));
  assert.deepEqual(c!.input, input);
});

test('explain says what counts and what does not', () => {
  const lines = explain(
    ready({
      ...JOB,
      pass: 0.9,
      cases: [
        {
          input: '1',
          expect: {
            action: 'x',
            title: 't',
            topic: { $new: ['Work'] },
            at: '2026-03-13',
            args: {},
          },
        },
        {
          input: '2',
          unseen: true,
          expect: { action: 'y', title: 't', tags: ['a'], args: { b: 1 } },
        },
      ],
      schema: {
        properties: { action: {}, who: { properties: { name: {} } }, tags: { items: {} } },
      },
      grade: { title: 'ignore', at: 'time' },
      must: ['action'],
      closed: ['args'],
    }),
  );
  assert.deepEqual(lines, [
    'A model passes when 2 of 2 cases are fully right.',
    'Of the 1 unseen, 1 must be right too.',
    'Must be exactly what you wrote: action, tags[] (in 1 of 2 cases), args.b (in 1 of 2 cases)',
    'Must be the same moment, in any time zone: at (in 1 of 2 cases)',
    'Judged by the $ rule in the case: topic ($new) (in 1 of 2 cases)',
    'Must hold the items you wrote, no more and no fewer, in any order: tags (in 1 of 2 cases)',
    'May hold nothing you did not write: args',
    'One mistake here and the model fails: action',
    'Not checked, as you asked: title',
    'Not checked, because no case mentions it: who',
    'Only what you wrote in "expect" is checked. Anything else in an answer is let through.',
  ]);
  assert.match(explain(expecting('reschedule')).join('\n'), /don't matter: the answer/);
});

test('explain does not call a list ignored when one of its fields counts', () => {
  const lines = explain(
    expecting(
      { items: [{ kind: 'a', title: 'b' }] },
      { grade: { '*': 'ignore', 'items[].kind': 'exact' } },
    ),
  );
  assert.ok(lines.includes('Not checked, as you asked: items[].title'), lines.join('\n'));
});

test('numbers, true, false and null are asked for as text, like labels', () => {
  for (const expect of [4, true, null, { $near: [4, 1] }] as Json[])
    assert.equal(expecting(expect).want, 'text', JSON.stringify(expect));
  assert.ok(fits(4, '4.', expecting(4)));
  assert.ok(fits(true, 'True', expecting(true)));
  assert.ok(!fits(4, '5', expecting(4)));
  assert.ok(fits({ $near: [4, 1] }, '5', expecting({ $near: [4, 1] })));
  const mixed = jobWith({
    cases: [
      { input: 'a', expect: 'billing' },
      { input: 'b', expect: null },
    ],
  });
  assert.equal(mixed.want, 'text');
});

test('a list as the whole answer is stopped, because many companies only give an object', () => {
  assert.throws(() => expecting(['red']), /Case "a" expects a list.*\{ "items": \[/);
  assert.throws(() => expecting({ $includes: ['red'] }), /expects a list/);
  const some = [
    { input: 'a', expect: { team: 'x' } },
    { input: 'b', expect: null },
  ];
  assert.throws(() => jobWith({ cases: some }), /Case "2" expects null.*object/);
  expecting(['red'], { schema: { type: 'array' } });
});

test('a number that a computer would round is refused', () => {
  assert.throws(() => expecting({ id: 1234567890123456800 }), /id.*Write it as text/);
});

test('one input can not have two different answers', () => {
  const [a] = JOB.cases as Case[];
  const other = { ...a!, id: 'other', expect: { kind: 'event' } };
  assert.throws(() => jobWith({ cases: [a!, other] }), /"a" and "other" have the same input/);
});

test('a setting of the company itself is shown where it belongs', () => {
  const models = [{ model: 'openai:gpt-6-luna', temperature: 0 } as never];
  assert.throws(() => jobWith({ models }), /"settings": \{ "temperature": 0 \}/);
});

test('names that could fool the reader of the preview are refused', () => {
  const url = 'https://acme.example/v1';
  for (const name of ['OpenAI', 'a\u001b[2K', 'open ai', 'open\u0430i'])
    assert.throws(
      () => jobWith({ providers: { [name]: { url } }, models: [`${name}:x`] }),
      SetupError,
      JSON.stringify(name),
    );
  const providers = { acme: { url } };
  for (const id of ['x\r\u001b[2K', 'x\n- OpenAI', 'x y'])
    assert.throws(() => jobWith({ providers, models: [`acme:${id}`] }), /space/, id);
});

test('only a name that ends in _API_KEY can be asked for', () => {
  const url = 'https://acme.example/v1';
  for (const key of ['GITHUB_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'DATABASE_URL'])
    assert.throws(
      () => jobWith({ providers: { acme: { url, key } }, models: ['acme:x'] }),
      /_API_KEY/,
    );
});

test('a wrong part of a provider is named before anything is sent', () => {
  const acme = (more: object) => () =>
    jobWith({
      providers: { acme: { url: 'https://acme.example/v1', ...more } },
      models: ['acme:x'],
    });
  assert.throws(acme({ keyHeader: 'api key' }), /"keyHeader"/);
  assert.throws(acme({ request: 1 }), /request.*function/);
  assert.throws(acme({ request: () => ({}) }), /read.*function/);
});

test('your own rule that stops on the right answer is a mistake in the job', () => {
  // deno-lint-ignore no-explicit-any
  const n = (a: any) => a.foo.bar;
  assert.throws(() => expecting({ n: 12 }, { grade: { n } }), /n in case "a".*rule stopped/);
  // deno-lint-ignore no-explicit-any
  const deep = { n: (a: any) => a.name.trim() === 'x' };
  expecting({ n: { name: { $any: true } } }, { grade: deep });
});
