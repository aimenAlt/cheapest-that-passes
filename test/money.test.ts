import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

import { SetupError } from '../src/errors.ts';
import { atMost, costOf, dollars } from '../src/money.ts';
import { Provider } from '../src/provider.ts';
import { askAll, callsFor, missing, mostFor, results } from '../src/run.ts';
import { memoryStore } from '../src/store.ts';
import type { Job, Price, Question, ReadyModel, Reply } from '../src/types.ts';
import { jobWith, says, stub } from './helpers.ts';

const wait = (ms: number) => new Promise<void>((r) => void setTimeout(r, ms));

/** A company on this computer. It charges for every request it gets, answered or not. */
async function company(answer: (nth: number) => Promise<object>) {
  let asked = 0;
  let open = 0;
  let mostOpen = 0;
  const server = createServer((request, response) => {
    void (async () => {
      const nth = asked++;
      mostOpen = Math.max(mostOpen, ++open);
      response.on('close', () => open--);
      request.resume();
      response.end(JSON.stringify(await answer(nth)));
    })();
  });
  await new Promise<void>((r) => void server.listen(0, '127.0.0.1', r));
  class Here extends Provider {
    override url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    request(q: Question) {
      return { path: '/ask', body: { model: q.model, prompt: q.input, max_tokens: q.maxTokens } };
    }
    read(r: Reply): Reply {
      return r;
    }
  }
  const close = () => {
    server.closeAllConnections();
    server.close();
  };
  return { provider: new Here(), close, asked: () => asked, mostOpen: () => mostOpen };
}

const price: Price = { input: 1, output: 1000 };
const twenty: Partial<Job> = {
  maxTokens: 1000,
  cases: Array.from({ length: 20 }, (_, i) => ({ input: `buy ${i}`, expect: { kind: 'todo' } })),
};
const jobFor = (provider: Provider, more: Partial<Job> = {}) =>
  jobWith({
    ...twenty,
    providers: { here: provider },
    models: [{ model: 'here:x', price }],
    ...more,
  });

test('slow calls under way at once never pass the limit', async () => {
  // Every answer is as long as allowed: about a dollar each.
  const dear = says({ kind: 'todo' }, { inputTokens: 100, outputTokens: 1000 });
  const c = await company(async () => (await wait(40), dear));
  const store = memoryStore();
  const result = await askAll(jobFor(c.provider), { store, env: {}, maxDollars: 5, atOnce: 8 });
  c.close();
  const charged = c.asked() * dollars(price, 100, 1000);
  assert.ok(charged <= 5, `charged $${charged}`);
  assert.ok(Math.abs(result.spent - charged) < 1e-9);
  assert.equal(result.stopped, true);
  assert.ok(c.mostOpen() > 1, 'they were under way together');
  assert.equal(c.asked(), 4);
});

test('money that is only set aside does not end the run', async () => {
  // Each could cost a dollar and costs a cent, so all twenty fit, if it waits for change.
  const cheap = says({ kind: 'todo' }, { inputTokens: 100, outputTokens: 10 });
  const c = await company(async () => (await wait(10), cheap));
  const store = memoryStore();
  const result = await askAll(jobFor(c.provider), { store, env: {}, maxDollars: 2, atOnce: 8 });
  c.close();
  assert.deepEqual([c.asked(), result.stopped], [20, false]);
  assert.ok(result.spent < 0.21);
});

test('a call that timed out keeps its money, and so does each new try', async () => {
  const c = await company(() => new Promise(() => {}));
  const job = jobFor(c.provider);
  const options = { env: {}, timeoutMs: 40, sleep: async () => {} };
  const result = await askAll(job, { ...options, store: memoryStore(), maxDollars: 5, atOnce: 8 });
  c.close();
  const most = mostFor(callsFor(job)[0]!)!;
  assert.ok(c.asked() * most <= 5, `${c.asked()} calls`);
  assert.ok(Math.abs(result.spent - c.asked() * most) < 1e-9);
  assert.equal(result.stopped, true);
});

test('the most a call can cost uses the dearest step and the longest answer', () => {
  const steps = { input: 1, output: 2, over: { tokens: 1000, input: 5, output: 10 } };
  assert.equal(dollars(steps, 1000, 1e6), 2.001);
  assert.equal(dollars(steps, 1001, 0), 0.005005, 'the step counts for the whole call');
  assert.ok(atMost(steps, 'x'.repeat(500), 100) >= dollars(steps, 1500, 100));
  assert.ok(atMost(price, 'é'.repeat(50), 0) >= dollars(price, 100, 0), 'bytes, not letters');
});

test('settings that allow a longer answer, or several, count too', async () => {
  const c = await company(async () => says({ kind: 'todo' }));
  const most = (settings: NonNullable<ReadyModel['settings']>) =>
    mostFor(callsFor(jobFor(c.provider, { models: [{ model: 'here:x', price, settings }] }))[0]!)!;
  c.close();
  const plain = most({ temperature: 0 });
  assert.ok(most({ max_tokens: 50_000 }) > 49 * plain);
  assert.ok(most({ generationConfig: { maxOutputTokens: 50_000 } }) > 49 * plain);
  assert.ok(most({ n: 4 }) > 3.9 * plain);
  assert.ok(most({ max_tokens: 5 }) > 0.99 * plain, 'never less than the job says');
  assert.throws(() => most({ max_tokens: null }), SetupError);
});

test('a cost that is not known is never 0', () => {
  const far = { price, own: false } as ReadyModel;
  const mine = { own: true } as ReadyModel;
  const reply = (more: Partial<Reply>): Reply => ({ text: '', ending: 'done', ...more });
  assert.equal(costOf(far, reply({ inputTokens: 5 })), undefined);
  assert.equal(costOf(far, reply({ inputTokens: NaN, outputTokens: 5 })), undefined);
  assert.equal(costOf(far, reply({ inputTokens: -5, outputTokens: 5 })), undefined);
  assert.equal(costOf(far, reply({ dollars: 0 })), undefined);
  assert.equal(costOf(far, reply({ dollars: NaN })), undefined);
  assert.equal(costOf(far, reply({ dollars: 0.5 })), 0.5);
  assert.equal(costOf(mine, reply({ dollars: 0 })), 0);
  assert.equal(costOf(mine, reply({})), undefined);
});

test('a token count that makes no sense does not switch the limit off', async () => {
  const odd = { text: '{}', ending: 'done', inputTokens: 'many', outputTokens: 5 };
  const c = await company(async () => odd);
  const store = memoryStore();
  const result = await askAll(jobFor(c.provider), { store, env: {}, maxDollars: 5 });
  c.close();
  assert.ok(result.spent <= 5);
  assert.equal(c.asked(), 4);
});

test('a price of 0 for a company far away is not a price', async () => {
  const models = [{ model: 'openai:x', price: { input: 0, output: 0 } }];
  const job = jobWith({ models });
  const store = memoryStore();
  assert.equal(mostFor(missing(job, store)[0]!), undefined);
  await assert.rejects(askAll(job, { store, env: {}, maxDollars: 1 }), SetupError);
});

test('answers whose cost is not known are counted, and never win', async () => {
  const c = await company(async () => ({ text: '{"kind":"todo"}', ending: 'done' }));
  const job = jobFor(c.provider);
  const store = memoryStore();
  const asked = await askAll(job, { store, env: {}, maxDollars: 100 });
  c.close();
  const { rows, cheapest } = results(job, store, asked);
  assert.deepEqual([rows[0]!.right, rows[0]!.dollarsPer1000, cheapest], [20, undefined, undefined]);
});

test('a limit has to be a number', async () => {
  for (const maxDollars of [NaN, -1, '5' as unknown as number])
    await assert.rejects(
      askAll(jobWith(), { store: memoryStore(), env: {}, maxDollars }),
      SetupError,
    );
});

test('calls that nobody knows the cost of are named, not counted as 0', async () => {
  const job = jobWith({ models: ['openai:not-in-any-list'] });
  const { fetch } = stub({
    choices: [{ message: { content: '{}' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 5, completion_tokens: 5 },
  });
  const env = { OPENAI_API_KEY: 'made-up' };
  const options = { store: memoryStore(), env, fetch, maxDollars: 1, unpriced: true };
  const { spent, uncounted } = await askAll(job, options);
  assert.deepEqual([spent, uncounted], [0, 2]);
});

/** The most that one question can cost, by the model's settings. */
const mostWith = (model: string, settings: NonNullable<ReadyModel['settings']>) =>
  mostFor(callsFor(jobWith({ models: [{ model, settings }] }))[0]!);

test('a class that leaves out the answer limit has no "most", and is not asked by itself', async () => {
  class Endless extends Provider {
    override url = 'https://acme.example';
    request = (q: Question) => ({ path: '/', body: { m: q.model, p: q.input } });
    read = (r: Reply) => r;
  }
  const job = jobFor(new Endless());
  assert.equal(mostFor(callsFor(job)[0]!), undefined);
  const { fetch, sent } = stub(says({ kind: 'todo' }, { outputTokens: 60_000 }));
  const options = { store: memoryStore(), env: {}, fetch, maxDollars: 1 };
  await assert.rejects(askAll(job, options), /answer limit.*maxTokens/);
  assert.equal(sent.length, 0);
  // With a limit of its own under "settings" it can be counted.
  const models = [{ model: 'here:x', price, settings: { max_tokens: 50 } }];
  assert.ok(mostFor(callsFor(jobFor(new Endless(), { models }))[0]!)! > 0);
});

test('a class may hold a smaller limit of its own', () => {
  class Small extends Provider {
    override url = 'https://acme.example';
    request = (q: Question) => ({ path: '/', body: { cap: Math.min(q.maxTokens, 100) } });
    read = (r: Reply) => r;
  }
  assert.ok(mostFor(callsFor(jobFor(new Small()))[0]!)! > 0);
});

test('settings that change the price need a price of their own', () => {
  assert.throws(
    () => mostWith('openrouter:deepseek/deepseek-v4-flash', { models: ['x'] }),
    /can't change the model/,
  );
  assert.equal(mostWith('openai:gpt-6-luna', { service_tier: 'priority' }), undefined);
  assert.equal(mostWith('openai:gpt-6-luna', { tools: [{ type: 'web_search' }] }), undefined);
  assert.ok(mostWith('openai:gpt-6-luna', { temperature: 0 }));
  const models = [{ model: 'openai:gpt-6-luna', price, settings: { service_tier: 'flex' } }];
  assert.ok(mostFor(callsFor(jobWith({ models }))[0]!));
});

test('a limit written as text counts, and one removed with its parent is refused', () => {
  const google = (generationConfig: null | { [key: string]: string }) =>
    mostWith('google:gemini-3.8-flash', { generationConfig });
  const plain = mostWith('google:gemini-3.8-flash', { labels: { a: 'b' } })!;
  assert.ok(google({ maxOutputTokens: '65536' })! > 10 * plain);
  assert.ok(google({ candidateCount: '8' })! > 7 * plain);
  assert.throws(() => google(null), /takes away the answer limit/);
});

test('a program on this computer is only free when you say so', async () => {
  const providers = { gw: { url: 'http://localhost:4000/v1' } };
  const gateway = jobWith({ providers, models: ['gw:gpt-6.1'] });
  assert.equal(mostFor(callsFor(gateway)[0]!), undefined);
  const options = { store: memoryStore(), env: {}, maxDollars: 1 };
  await assert.rejects(askAll(gateway, options), /on this computer.*"input": 0, "output": 0/);
  const free = { model: 'gw:mine', price: { input: 0, output: 0 } };
  assert.equal(mostFor(callsFor(jobWith({ providers, models: [free] }))[0]!), 0);
  assert.equal(mostFor(callsFor(jobWith({ models: ['ollama:llama3.2'] }))[0]!), 0);
});

test('a call that ended with an error of the server may have been charged', async () => {
  for (const status of [500, 503, 529]) {
    const { fetch } = stub({ error: 'x' }, status);
    const job = jobWith({ models: [{ model: 'openai:gpt-6-luna', price }], maxTokens: 10 });
    const env = { OPENAI_API_KEY: 'made-up-secret' };
    const options = { store: memoryStore(), env, fetch, maxDollars: 100, sleep: async () => {} };
    const { spent } = await askAll(job, options);
    assert.ok(spent >= 8 * mostFor(callsFor(job)[0]!)! * 0.99, `${status}: ${spent}`);
  }
});

test('a model that costs more than it can is left, and its answer is kept', async () => {
  // The company pays no attention to the longest answer: $5 a question, and not about $1.
  const long = says({ kind: 'todo' }, { inputTokens: 100, outputTokens: 5000 });
  const c = await company(async () => (await wait(5), long));
  const store = memoryStore();
  const job = jobFor(c.provider);
  const { spent, trouble } = await askAll(job, { store, env: {}, maxDollars: 100, atOnce: 1 });
  c.close();
  assert.equal(c.asked(), 1);
  assert.ok(Math.abs(spent - 5.0001) < 1e-9);
  assert.match(
    trouble[0]!.message,
    /cost \$5\.01.*more than the most it should.*not asked further/i,
  );
  assert.equal(missing(job, store).length, 19);
});

test('a company that is known to think past the limit goes on, with more set aside', async () => {
  const long = says({ kind: 'todo' }, { inputTokens: 100, outputTokens: 3000 });
  const c = await company(async () => (await wait(5), long));
  const provider = Object.assign(c.provider, { thinksPastLimit: true });
  const { spent, stopped } = await askAll(jobFor(provider), {
    store: memoryStore(),
    env: {},
    maxDollars: 11,
    atOnce: 1,
  });
  c.close();
  assert.deepEqual([c.asked(), stopped], [3, true]);
  assert.ok(spent <= 11);
});

test('near the limit, one call goes at a time', async () => {
  const dear = says({ kind: 'todo' }, { inputTokens: 100, outputTokens: 1000 });
  const c = await company(async () => (await wait(20), dear));
  const options = { store: memoryStore(), env: {}, maxDollars: 2.05, atOnce: 8 };
  await askAll(jobFor(c.provider), options);
  c.close();
  assert.deepEqual([c.asked(), c.mostOpen()], [2, 1]);
});

test('a question that never fits under the limit is said so, and other models go on', async () => {
  const c = await company(async () => says({ kind: 'todo' }));
  const models = [
    { model: 'here:dear', price },
    { model: 'here:cheap', price: { input: 0.1, output: 0.1 } },
  ];
  const job = jobFor(c.provider, { models });
  const result = await askAll(job, { store: memoryStore(), env: {}, maxDollars: 0.5 });
  c.close();
  assert.deepEqual([c.asked(), result.stopped], [20, false]);
  assert.equal(result.trouble.length, 1);
  assert.match(
    result.trouble[0]!.message,
    /One question to here:dear can cost up to about \$1\.01, more than your limit of \$0\.5.*--max-dollars 1\.01.*maxTokens/,
  );
});
