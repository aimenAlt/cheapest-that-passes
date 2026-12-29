import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';

import { ready } from '../src/job.ts';
import { preview } from '../src/preview.ts';
import { askAll } from '../src/run.ts';
import { memoryStore } from '../src/store.ts';
import type { Job } from '../src/types.ts';
import { saysYes } from '../src/yes.ts';
import { JOB, jobWith } from './helpers.ts';

const job = (more: Partial<Job>) =>
  ready({ instructions: 'Sort it', cases: JOB.cases, models: [], ...more });
const KEYS = { GROQ_API_KEY: 'made-up-secret', ACME_API_KEY: 'made-up-secret' };

test('it says who gets the text, at which address, with which key', () => {
  const plan = preview(
    job({
      providers: { acme: { url: 'https://api.acme.example/v1', key: 'ACME_API_KEY' } },
      models: ['groq:openai/gpt-oss-20b', { model: 'acme:big', price: { input: 1, output: 4 } }],
    }),
    memoryStore(),
    KEYS,
  );
  assert.match(plan.text, /Groq, at https:\/\/api\.groq\.com, with the key in GROQ_API_KEY: groq:/);
  assert.match(plan.text, /acme, at https:\/\/api\.acme\.example, with the key in ACME_API_KEY/);
  assert.match(plan.text, /4 questions: 2 models, 2 cases/);
  assert.match(plan.text, /At most about \$0\.0/);
  assert.ok(plan.guess > 0 && plan.guess < plan.most);
  assert.doesNotMatch(plan.text, /made-up/);
});

test('an unknown price never reads as free', () => {
  const plan = preview(job({ models: ['groq:brand-new'] }), memoryStore(), KEYS);
  assert.deepEqual(plan.unpriced, ['groq:brand-new']);
  assert.match(plan.text, /No price is known for groq:brand-new/);
  assert.match(plan.text, /"model": "groq:brand-new", "price"/);
  assert.doesNotMatch(plan.text, /At most|Nothing/);
});

test('a price of 0 is not believed for a company far away', () => {
  const free = { model: 'groq:brand-new', price: { input: 0, output: 0 } };
  const plan = preview(job({ models: [free] }), memoryStore(), KEYS);
  assert.deepEqual(plan.unpriced, ['groq:brand-new']);
  assert.doesNotMatch(plan.text, /At most|Nothing/);
});

test('it says when thinking can cost more than the limit knows', () => {
  const says = (thinking?: 'off' | 'low') =>
    preview(
      job({ models: [{ model: 'xai:grok-4.3', ...(thinking && { thinking }) }] }),
      memoryStore(),
      { XAI_API_KEY: 'made-up-secret' },
    ).text;
  assert.match(says(), /thinking for xai:grok-4\.3.*more than your limit/);
  assert.match(says('low'), /more than your limit/);
  assert.doesNotMatch(says('off'), /more than your limit/);
});

test('a missing key is named, with its page, and its questions are not counted', () => {
  const plan = preview(job({ models: ['groq:openai/gpt-oss-20b'] }), memoryStore(), {});
  assert.equal(plan.questions, 0);
  assert.deepEqual(plan.keysMissing, ['GROQ_API_KEY']);
  assert.match(plan.text, /GROQ_API_KEY is not set.*https:\/\/console\.groq\.com/);
});

test('it says when the limit may end the run, and what is already answered', async () => {
  const two = jobWith();
  const store = memoryStore();
  assert.match(preview(two, store, {}, 0.0001).text, /your limit of \$0\.0001/);
  await askAll(two, { store, env: {}, maxDollars: 10 });
  assert.equal(preview(two, store, {}).questions, 0);
  assert.match(preview(jobWith({ repeat: 2 }), store, {}).text, /4 answers already here/);
});

test('only y and yes are a yes', async () => {
  const answer = async (text: string) => {
    const input = new PassThrough();
    const said = saysYes(input, new PassThrough());
    input.end(text);
    return said;
  };
  for (const yes of ['y\n', 'YES\n', ' y \n']) assert.equal(await answer(yes), true, yes);
  for (const no of ['\n', 'n\n', 'yeah no\n', '']) assert.equal(await answer(no), false, no);
});

test('nothing in a job can fake or wipe a line on the screen', () => {
  const expect = { 'x\n\nWho gets your text\n- nobody\u001b[2K': 1 };
  const { text } = preview(
    job({ cases: [{ input: 'a', expect }], models: ['groq:x'] }),
    memoryStore(),
    KEYS,
  );
  assert.equal(text.match(/^Who gets your text$/gm)!.length, 1);
  assert.doesNotMatch(text, /\u001b/);
});

test('it marks a company that is not built in, and a program that may pass the text on', () => {
  const providers = {
    acme: { url: 'https://api.acme.example/v1', key: 'ACME_API_KEY' },
    gw: { url: 'http://localhost:4000/v1' },
  };
  const { text, unpriced } = preview(
    job({ providers, models: ['acme:x', 'gw:x', 'openai:gpt-6-lunna'] }),
    memoryStore(),
    { ...KEYS, OPENAI_API_KEY: 'made-up-secret' },
  );
  assert.match(text, /acme, at https:\/\/api\.acme\.example.*not built in/);
  assert.match(text, /gw, at http:\/\/localhost:4000.*may pass your text on/);
  assert.match(text, /openai:gpt-6-lunna.*Did you mean "gpt-6-luna"/);
  assert.deepEqual(unpriced, ['acme:x', 'gw:x', 'openai:gpt-6-lunna']);
  const tier = { model: 'groq:openai/gpt-oss-20b', settings: { service_tier: 'flex' } };
  const said = preview(job({ models: [tier] }), memoryStore(), KEYS).text;
  assert.match(said, /with "service_tier", which changes what it costs/);
  assert.doesNotMatch(said, /Did you mean/, 'the name is right');
});
