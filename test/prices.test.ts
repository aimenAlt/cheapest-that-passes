import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { cut } from '../scripts/cut-prices.ts';
import { COMPANIES } from '../src/companies.ts';
import { models } from '../src/models.ts';
import { PRICE_LIST, PRICES_DATE } from '../src/price-list.ts';
import { priceOf } from '../src/prices.ts';

const cost = (input: number, output: number, more = {}) => ({
  mode: 'chat',
  input_cost_per_token: input / 1e6,
  output_cost_per_token: output / 1e6,
  ...more,
});
/** One plain model for each company, since a company without any is refused. */
const rest = Object.fromEntries(
  ['openai', 'anthropic', 'gemini', 'xai', 'mistral', 'deepseek', 'groq', 'openrouter'].map((c) => [
    `${c}/plain`,
    cost(1, 2, { litellm_provider: c }),
  ]),
);
const google = (more: object, input = 1, output = 2) =>
  cut(
    { ...rest, 'gemini/m': cost(input, output, { litellm_provider: 'gemini', ...more }) },
    '2027-01-01',
  ).google!['m'];

test('the price list keeps the step for long inputs', () => {
  const step = {
    input_cost_per_token_above_200k_tokens: 4e-6,
    output_cost_per_token_above_200k_tokens: 18e-6,
    input_cost_per_token_above_200k_tokens_priority: 99e-6,
  };
  assert.deepEqual(google(step, 0.1, 12), {
    input: 0.1,
    output: 12,
    over: { tokens: 200_000, input: 4, output: 18 },
  });
  const two = { ...step, input_cost_per_token_above_128k_tokens: 2e-6 };
  assert.throws(() => google(two), /More than one price step/);
});

test('a price rise that is already announced counts now', () => {
  const scheduled_pricing = [{ input_cost_per_token: 3e-6, output_cost_per_token: 1e-6 }];
  assert.deepEqual(google({ scheduled_pricing }), { input: 3, output: 2 });
});

test('models that are gone, free, unpriced or not for chat are left out', () => {
  assert.equal(google({ deprecation_date: '2027-01-01' }), undefined);
  assert.ok(google({ deprecation_date: '2027-01-02' }));
  assert.equal(google({}, 0, 0), undefined);
  assert.equal(google({ output_cost_per_token: undefined }), undefined);
  assert.equal(google({ mode: 'embedding' }), undefined);
  assert.equal(google({ supported_endpoints: ['/v1/responses'] }), undefined);
});

test('the shipped list has every company that sends a bill, and a date', () => {
  assert.match(PRICES_DATE, /^\d{4}-\d\d-\d\d$/);
  for (const [name, { provider }] of Object.entries(COMPANIES)) {
    if (!provider.key) continue;
    const prices = Object.values(PRICE_LIST[name] ?? {});
    assert.ok(prices.length, name);
    for (const p of prices) assert.ok(p.input > 0 && p.output > 0 && (p.over?.input ?? 1) > 0);
  }
});

test('a price is never guessed from a similar name', () => {
  assert.ok(priceOf('anthropic', 'claude-haiku-5-5')?.over);
  assert.equal(priceOf('anthropic', 'claude-haiku-5'), undefined);
  assert.equal(priceOf('anthropic', 'toString'), undefined);
  assert.equal(priceOf('constructor', 'name'), undefined);
});

test('the models command shows prices, the date and which key is needed, never its value', () => {
  const text = models('groq', { GROQ_API_KEY: 'made-up-secret' });
  assert.match(text, /GROQ_API_KEY is set/);
  assert.match(text, /groq:openai\/gpt-oss-20b +\| \$/);
  assert.ok(text.includes(PRICES_DATE));
  assert.doesNotMatch(text, /made-up|anthropic:/);
  assert.throws(() => models('nope', {}), /Companies: openai, .*"price"/s);
});

test("the list carries LiteLLM's licence, where the compiler keeps it", () => {
  const text = readFileSync(new URL('../src/price-list.ts', import.meta.url), 'utf8');
  const notice = text.indexOf('Permission is hereby granted');
  assert.ok(notice > text.indexOf('import type'), 'above the import it is dropped with it');
  assert.ok(notice < text.indexOf('PRICES_DATE'));
});
