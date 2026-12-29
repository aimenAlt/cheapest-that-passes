import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { CallError } from '../src/errors.ts';
import { Provider } from '../src/provider.ts';
import { askAll, callsFor, missing, mostFor, results, run } from '../src/run.ts';
import { fileStore, memoryStore } from '../src/store.ts';
import type { AskFunction, Job, Question, ReadyJob, Reply, Store } from '../src/types.ts';
import { JOB, jobWith, says, stub } from './helpers.ts';

const job = jobWith();
const go = (j: ReadyJob, store: Store, more = {}) =>
  askAll(j, { store, env: {}, maxDollars: 10, sleep: async () => {}, ...more });
/** The same job, with something in front of the stand-in. */
const through = (wrap: (ask: AskFunction) => AskFunction) => {
  const fake = JOB.providers!.fake as AskFunction;
  return jobWith({ providers: { fake: wrap(fake) } });
};

test('an answer is asked for once, and kept in a file across runs', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'answers-')), 'a.jsonl');
  assert.equal(missing(job, fileStore(path)).length, 4);
  await go(job, fileStore(path));
  assert.equal(missing(job, fileStore(path)).length, 0);
  assert.equal((await go(job, fileStore(path))).spent, 0);
  const { rows } = results(job, fileStore(path));
  assert.equal(rows.flatMap((r) => r.results).length, 4);
  const changed = { ...job, instructions: 'Sort it well' };
  assert.equal(missing(changed, fileStore(path)).length, 4, 'new words need new answers');
});

test('a run that costs too much stops, and the next run goes on', async () => {
  const store = memoryStore();
  const one = jobWith({ maxTokens: 50, models: [JOB.models[1]!] });
  // Room for the first question at its dearest, and not for a second on top of what that one cost.
  const maxDollars = mostFor(missing(one, store)[0]!)! + 0.00005;
  const first = await go(one, store, { atOnce: 1, maxDollars });
  assert.deepEqual([first.stopped, missing(one, store).length], [true, 1]);
  assert.ok(first.spent <= maxDollars);
  assert.equal((await go(one, store)).stopped, false);
  assert.equal(missing(one, store).length, 0);
});

test('a model that can not be asked is reported, and the others go on', async () => {
  const j = jobWith({
    models: [...JOB.models, { model: 'openai:x', price: { input: 1, output: 1 } }],
  });
  const store = memoryStore();
  const { trouble } = await go(j, store);
  assert.deepEqual(trouble, [
    {
      model: 'openai:x',
      message: 'Set OPENAI_API_KEY first. Make one at https://platform.openai.com/api-keys',
    },
  ]);
  assert.deepEqual(
    results(j, store).rows.map((r) => r.verdict),
    ['maybe luck', 'no', 'not finished'],
  );
});

test('a lost connection is tried again', async () => {
  let first = true;
  const flaky = through((ask) => async (q) => {
    if (!first) return ask(q);
    first = false;
    throw new CallError('network', 'gone');
  });
  const store = memoryStore();
  assert.deepEqual((await go(flaky, store)).trouble, []);
  assert.equal(missing(flaky, store).length, 0);
});

test('two cases with the same words share one answer, and both are scored', async () => {
  const [a] = JOB.cases as Exclude<typeof JOB.cases, string>;
  const twins = jobWith({ cases: [a!, { ...a!, id: 'twin' }] });
  const store = memoryStore();
  assert.equal(missing(twins, store).length, 2, 'one for each model');
  await go(twins, store);
  const [big] = results(twins, store).rows;
  assert.deepEqual([big!.right, big!.cases], [2, 2]);
});

test('run does it all from code', async () => {
  const { cheapest, rows } = await run(JOB, { maxDollars: 1 });
  assert.equal(cheapest?.model, 'fake:big');
  assert.equal(rows.length, 2);
});

/** Ten cases for one model that fails in its own way. */
const ten = (ask: AskFunction, more: Partial<Job> = {}) =>
  jobWith({
    cases: Array.from({ length: 10 }, (_, i) => ({ input: `buy ${i}`, expect: { kind: 'todo' } })),
    providers: { fake: ask },
    models: [{ model: 'fake:x', price: { input: 1, output: 1 } }],
    ...more,
  });
const bad = () => new CallError('bad request', '400 no', { status: 400 });

test('one refused question does not drop the model', async () => {
  const store = memoryStore();
  const job = ten(async (q) => {
    if (q.input === 'buy 2') throw bad();
    return says({ kind: 'todo' });
  });
  const { trouble } = await go(job, store);
  assert.deepEqual(trouble, [{ model: 'fake:x', caseId: '3', message: '400 no' }]);
  const [row] = results(job, store).rows;
  assert.deepEqual([row!.right, row!.cases, row!.verdict], [9, 9, 'not finished']);
});

test('a model that refuses every question is left early, and reported once', async () => {
  let asked = 0;
  const job = ten(async () => {
    asked++;
    throw bad();
  });
  const { trouble } = await go(job, memoryStore(), { atOnce: 1 });
  assert.equal(asked, 3);
  assert.equal(trouble.length, 1);
  assert.equal(trouble[0]!.caseId, undefined);
  assert.match(trouble[0]!.message, /400 no/);
});

test('a bad key, no credit or an unknown model ends that model at once', async () => {
  for (const fault of ['key refused', 'no credit', 'no such model'] as const) {
    let asked = 0;
    const job = ten(
      async (q) => {
        if (q.model === 'y') return says({ kind: 'todo' });
        asked++;
        throw new CallError(fault, 'no');
      },
      { models: ['x', 'y'].map((m) => ({ model: `fake:${m}`, price: { input: 1, output: 1 } })) },
    );
    const store = memoryStore();
    const { trouble } = await go(job, store, { atOnce: 1 });
    assert.deepEqual([asked, trouble], [1, [{ model: 'fake:x', message: 'no' }]]);
    assert.equal(results(job, store).cheapest?.model, 'fake:y');
  }
});

test('two settings of one model are two rows', async () => {
  const price = { input: 1, output: 1 };
  const settings = ['low', 'high'].map((effort) => ({ effort }));
  class Echo extends Provider {
    override url = 'https://acme.example';
    request = (q: Question) => ({
      path: '/',
      body: { model: q.model, input: q.input, limit: q.maxTokens },
    });
    read = (r: Reply) => r;
  }
  const job = jobWith({
    providers: { acme: new Echo() },
    models: settings.map((s) => ({ model: 'acme:x', price, settings: s })),
  });
  const store = memoryStore();
  const net = (async (_: string, { body }: RequestInit) => {
    const { effort, input } = JSON.parse(body as string) as Record<string, string>;
    const kind = effort === 'high' && /at/.test(input!) ? 'event' : 'todo';
    return Response.json(says({ kind }));
  }) as typeof fetch;
  await go(job, store, { fetch: net });
  const { rows } = results(job, store);
  assert.deepEqual(
    rows.map((r) => r.right),
    [1, 2],
  );
  assert.notEqual(rows[0]!.model, rows[1]!.model);
});

test('a reply that the class can not read is kept, and read for free once the class is right', async () => {
  class Acme extends Provider {
    override url = 'https://acme.example';
    override key = 'ACME_API_KEY';
    readonly right: boolean;
    constructor(right: boolean) {
      super();
      this.right = right;
    }
    request = (q: Question) => ({ path: '/', body: { input: q.input, limit: q.maxTokens } });
    read(r: { output: string }): Reply {
      if (!this.right) (r as unknown as { nothing: string[] }).nothing[0]!.trim();
      return { text: r.output, ending: 'done', inputTokens: 5, outputTokens: 5 };
    }
  }
  const jobOf = (right: boolean) =>
    jobWith({
      providers: { acme: new Acme(right) },
      models: [{ model: 'acme:x', price: { input: 1, output: 1 } }],
    });
  const { sent, fetch } = stub({ output: '{"kind":"todo"}', echo: 'secret-1' });
  const store = memoryStore();
  const wrong = jobOf(false);
  const asked = await go(wrong, store, { fetch, env: { ACME_API_KEY: 'secret-1' } });
  assert.ok(asked.spent > 0, 'it may have been charged');
  assert.equal(asked.trouble.length, 2);
  assert.match(asked.trouble[0]!.message, /could not be read.*run again, for free/);
  const early = results(wrong, store, asked);
  assert.equal(early.rows[0]!.verdict, 'not finished');
  assert.equal(early.trouble.length, 2, 'said once');
  assert.equal(results(wrong, store).trouble.length, 2, 'and said again next time');

  const right = jobOf(true);
  assert.equal(missing(right, store).length, 0);
  assert.deepEqual([results(right, store).rows[0]!.cases, sent.length], [2, 2]);
  assert.doesNotMatch(JSON.stringify(callsFor(right).map((c) => store.get(c.key))), /secret-1/);
});

test('a reply without the right shape is reported, not graded', async () => {
  for (const nonsense of [undefined, {}, { text: { kind: 'todo' }, ending: 'done' }]) {
    const store = memoryStore();
    const job = ten(async () => nonsense as unknown as Reply);
    const { trouble } = await go(job, store);
    assert.match(trouble[0]!.message, /text.*ending/);
    assert.equal(results(job, store).rows[0]!.cases, 0);
  }
});

test('an error of ours stops the others, and keeps what was under way', async () => {
  let asked = 0;
  const job = ten(async () => {
    const nth = asked++;
    await new Promise((r) => setTimeout(r, nth ? 20 : 1));
    return says({ kind: 'todo' });
  });
  const inner = memoryStore();
  let puts = 0;
  const store: Store = {
    get: inner.get,
    put(kept) {
      if (!puts++) throw new Error('the disk is full');
      inner.put(kept);
    },
  };
  await assert.rejects(go(job, store), /the disk is full/);
  assert.deepEqual([asked, puts], [4, 4]);
});

/** A one-line service that sends these replies, one after another. */
const replies = (...bodies: string[]) => {
  const job = jobWith({
    cases: [{ input: 'buy milk', expect: { kind: 'todo' } }],
    providers: { acme: { url: 'https://acme.example/v1' } },
    models: [{ model: 'acme:x', price: { input: 1, output: 1 } }],
  });
  const fetch = (async () => new Response(bodies.shift())) as unknown as typeof globalThis.fetch;
  return { job, fetch };
};
const RIGHT = JSON.stringify({
  choices: [{ message: { content: '{"kind":"todo"}' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 5, completion_tokens: 5 },
});

test('a company that breaks off half-way is asked again, and both tries are counted', async () => {
  const broken = JSON.stringify({ error: { message: 'overloaded' } });
  const store = memoryStore();
  const { job, fetch } = replies(broken, RIGHT);
  const { spent, trouble } = await go(job, store, { fetch });
  assert.deepEqual(trouble, []);
  assert.equal(results(job, store).rows[0]!.right, 1);
  assert.ok(spent > mostFor(callsFor(job)[0]!)!, 'the first try may have been charged too');
});

test('a reply that is not JSON at all is not kept: the next run asks again', async () => {
  const store = memoryStore();
  const { job, fetch } = replies('<html>Be right back</html>', RIGHT);
  assert.match((await go(job, store, { fetch })).trouble[0]!.message, /not JSON/);
  assert.equal(missing(job, store).length, 1);
  assert.deepEqual((await go(job, store, { fetch })).trouble, []);
  assert.equal(results(job, store).rows[0]!.right, 1);
});

test('a request that holds the time is stopped before it is paid for', async () => {
  for (const time of [() => Date.now(), () => new Date().toISOString().slice(0, 10)]) {
    class Acme extends Provider {
      override url = 'https://acme.example';
      request = (q: Question) => ({ path: '/', body: { t: time(), limit: q.maxTokens } });
      read = (r: Reply) => r;
    }
    const job = jobWith({
      providers: { acme: new Acme() },
      models: [{ model: 'acme:x', price: { input: 1, output: 1 } }],
    });
    assert.throws(() => missing(job, memoryStore()), /another request each time.*Leave out times/);
  }
  assert.ok(Math.abs(Date.now() - performance.timeOrigin - performance.now()) < 60_000);
});

test('the reason a question kept failing is said when the limit ends its tries', async () => {
  const j = ten(async () => {
    throw new CallError('network', 'The line is dead');
  });
  const most = mostFor(callsFor(j)[0]!)!;
  const { stopped, trouble } = await go(j, memoryStore(), { atOnce: 1, maxDollars: most * 1.5 });
  assert.equal(stopped, true);
  assert.match(trouble[0]!.message, /The line is dead/);
});
