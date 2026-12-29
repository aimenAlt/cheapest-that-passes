import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ask } from '../src/index.ts';
import { callsFor } from '../src/run.ts';
import type { Reply } from '../src/types.ts';
import { jobWith, says, stub } from './helpers.ts';

const question = { instructions: '', input: 'x' };
const say = (text: string) => ({ me: async () => ({ text, ending: 'done' as const }) });

test('JSON inside a code fence is read', async () => {
  const fence = '```';
  const providers = say(`Sure!\n${fence}json\n{"a":1}\n${fence}`);
  assert.deepEqual((await ask('me:x', question, { providers })).json, { a: 1 });
});

test('anything else has no json, and its text is there to look at', async () => {
  const reply = await ask('me:x', question, { providers: say('I am not sure') });
  assert.ok(!('json' in reply));
  assert.equal(reply.text, 'I am not sure');
});

test('the fixes of a job work in a product too', async () => {
  const fixes = [{ name: 'add b', apply: (a: { a: number }) => ({ ...a, b: 2 }) }];
  const reply = await ask('me:x', question, { providers: say('{"a":1}'), fixes });
  assert.deepEqual(reply.json, { a: 1, b: 2 });
});

test('a product sends the very request that a run was scored on', async () => {
  const model = { model: 'acme:x', settings: { effort: 'low' } };
  const reply = { choices: [{ message: { content: '{"kind":"todo"}' }, finish_reason: 'stop' }] };
  const providers = { acme: { url: 'https://acme.example/v1', key: 'ACME_API_KEY' } };
  const { sent, fetch } = stub(reply);
  const options = { providers, fetch, env: { ACME_API_KEY: 'secret-1' } };
  const input = { text: 'buy milk' };
  const schema = { type: 'object' };
  const { json } = await ask(model, { instructions: 'Sort it', input, schema }, options);
  assert.deepEqual(json, { kind: 'todo' });
  const job = jobWith({
    providers,
    schema,
    models: [model],
    cases: [{ input, expect: { kind: 'todo' } }],
  });
  assert.equal(sent[0]!.body, callsFor(job)[0]!.built!.body);
});

test('no json comes with a plain reason', async () => {
  const reply = (more: Partial<Reply>) => ({ me: async () => says({ a: 1 }, more) });
  const why = async (more: Partial<Reply>) =>
    (await ask('me:x', question, { providers: reply(more) })).why;
  assert.match((await why({ ending: 'cut off' }))!, /cut off.*maxTokens.*2000/);
  assert.match((await why({ ending: 'refused' }))!, /refused/);
  assert.match((await why({ text: 'I am not sure' }))!, /not JSON/);
  assert.equal(await why({}), undefined);
});

test('a cost that is not known is left out, not 0', async () => {
  const model = { model: 'acme:x', price: { input: 1, output: 1 } };
  const { fetch } = stub({ choices: [{ message: { content: '1' }, finish_reason: 'stop' }] });
  const providers = { acme: { url: 'https://acme.example/v1' } };
  assert.ok(!('dollars' in (await ask(model, question, { providers, fetch, env: {} }))));
});

test('what is missing in a question is said in words', async () => {
  const providers = say('1');
  const wrong = (q: object) => ask('me:x', q as typeof question, { providers });
  await assert.rejects(wrong({ input: 'x' }), /"instructions"/);
  await assert.rejects(wrong({ instructions: '' }), /"input"/);
  await assert.rejects(wrong({ ...question, maxTokens: 0 }), /"maxTokens"/);
});

test('a fix that throws names itself', async () => {
  const apply = () => {
    throw new Error('no such field');
  };
  const settings = { providers: say('1'), fixes: [{ name: 'tidy', apply }] };
  await assert.rejects(ask('me:x', question, settings), /"tidy".*no such field/);
});

test('earlier tries that may have been charged are counted', async () => {
  const good = { choices: [{ message: { content: '1' }, finish_reason: 'stop' }] };
  const bodies = [{ error: { message: 'broke off' } }, good, good];
  const fetch = (async () => Response.json(bodies.shift())) as unknown as typeof globalThis.fetch;
  const providers = { acme: { url: 'https://acme.example/v1' } };
  const settings = { providers, fetch, env: {} };
  assert.equal((await ask('acme:x', question, settings)).alsoCharged, 1);
  assert.ok(!('alsoCharged' in (await ask('acme:x', question, settings))));
});

test('a setting in the wrong place is named, not passed over', async () => {
  const wrong = (more: object) => ask('me:x', { ...question, ...more }, { providers: say('1') });
  await assert.rejects(
    wrong({ thinking: 'low' }),
    /"thinking".*\{ "model": "me:x", "thinking": "low" \}/,
  );
  await assert.rejects(wrong({ instruction: 'x' }), /"instruction".*Did you mean "instructions"/);
});
