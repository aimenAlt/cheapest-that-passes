import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type Asked, type Fault, httpError } from '../src/errors.ts';

const asked: Asked = {
  who: 'OpenAI',
  model: 'some-model',
  key: 'OPENAI_API_KEY',
  keyPage: 'https://platform.openai.com/api-keys',
};
const none = new Headers();
const openai = (message: string, more = {}) => JSON.stringify({ error: { message, ...more } });

/** What a company says, what it means, and the fix a person should read. */
const CASES: [number, string, Fault, RegExp, Partial<Asked>?][] = [
  [
    401,
    openai('Incorrect API key provided'),
    'key refused',
    /in OPENAI_API_KEY.*Make one at https/,
  ],
  [400, openai('Incorrect API key provided'), 'key refused', /in OPENAI_API_KEY/],
  [
    400,
    openai('API key not valid.', { status: 'API_KEY_INVALID' }),
    'key refused',
    /refused the key/,
  ],
  [403, openai('No access'), 'key refused', /allowed to use some-model/],
  [403, openai('Your input was flagged'), 'bad request', /refused this question/],
  [402, '{"message":"Insufficient Balance"}', 'no credit', /Add credit/],
  [429, openai('Slow down', { code: 'insufficient_quota' }), 'no credit', /Add credit/],
  [
    429,
    openai('x', { details: { error_code: 'enforced_spend_limit_reached' } }),
    'no credit',
    /limit/,
  ],
  [400, openai('Your credit balance is too low'), 'no credit', /Add credit/],
  [404, openai('Not found'), 'no such model', /called "some-model".*spelling/],
  [400, openai('The model `x` does not exist'), 'no such model', /spelling/],
  [404, openai('model "x" not found'), 'no such model', /ollama pull some-model/, { here: true }],
  [429, openai('Slow down'), 'busy', /Wait a little/],
  [529, openai('Overloaded'), 'server', /later/],
  [504, '<html>', 'timeout', /too long to answer.*a web page came back/],
  [413, 'too big', 'too long', /Shorten the input/],
  [400, openai('x', { code: 'context_length_exceeded' }), 'too long', /"maxTokens"/],
  [400, openai('prompt is too long: 300000 tokens'), 'too long', /reads more/],
  [
    400,
    openai('Invalid schema for response_format'),
    'schema refused',
    /"required"/,
    { schema: true },
  ],
  [400, openai('Invalid schema for response_format'), 'bad request', /refused this question/],
  [
    400,
    openai('adaptive thinking is not supported'),
    'thinking refused',
    /"high"/,
    { thinking: 'high' },
  ],
  [400, openai('x', { code: 'json_validate_failed' }), 'bad answer', /proper JSON/],
  [400, openai('Something new'), 'bad request', /Something new/],
];

test('what a company means is found, whatever number it uses', () => {
  for (const [status, said, fault, fix, more] of CASES) {
    const error = httpError(status, said, none, { ...asked, ...more });
    assert.equal(error.fault, fault, `${status} ${said}`);
    assert.match(error.message, fix);
    assert.match(error.message, new RegExp(`\\(${status}`), 'the number is there to search for');
    assert.ok(!error.message.includes('{"'), 'no JSON to read through');
  }
});

test('the question decides nothing for the others, but a key or a schema does', () => {
  const whole = (status: number, said: string, more = {}) =>
    httpError(status, said, none, { ...asked, ...more }).wholeModel;
  assert.deepEqual(
    [whole(401, ''), whole(400, 'bad schema', { schema: true }), whole(400, ''), whole(413, '')],
    [true, true, false, false],
  );
});

test('the wait is read in every way that companies write it', () => {
  const wait = (headers: Record<string, string>, said = '') =>
    httpError(429, said, new Headers(headers)).waitMs;
  assert.equal(wait({ 'retry-after': '2' }), 2000);
  assert.equal(wait({ 'retry-after-ms': '150', 'retry-after': '1' }), 150);
  assert.equal(wait({}, '{"details":[{"retryDelay": "37s"}]}'), 37_000);
  assert.equal(wait({}), undefined);
  assert.equal(wait({ 'retry-after': 'soon' }), undefined);
  const date = wait({ 'retry-after': new Date(Date.now() + 60_000).toUTCString() })!;
  assert.ok(date > 57_000 && date <= 60_000, String(date));
  assert.equal(wait({ 'retry-after': new Date(0).toUTCString() }), 0);
});

test('a company that says not to try again is believed', () => {
  assert.equal(httpError(500, '', none).again, true);
  assert.equal(httpError(500, '', new Headers({ 'x-should-retry': 'false' })).again, false);
});

test('a long error is cut short', () => {
  assert.ok(httpError(400, 'x'.repeat(5000), none).message.length < 500);
});

test('an error on the side of the company may have cost something, and being busy did not', () => {
  const costs = [400, 429, 500, 502, 503, 520, 529].filter((s) => httpError(s, '', none).mayCost);
  assert.deepEqual(costs, [500, 502, 503, 520, 529]);
});

test('without a key in the job, a refusal says that one is wanted', () => {
  const { message } = httpError(401, openai('bad token'), none, { who: 'a.example', model: 'x' });
  assert.match(message, /a\.example wants a key, and none was sent.*"key": "ACME_API_KEY"/);
  assert.doesNotMatch(message, /refused the key/);
});
