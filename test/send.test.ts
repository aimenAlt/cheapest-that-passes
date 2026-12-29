import assert from 'node:assert/strict';
import { createServer, type RequestListener } from 'node:http';
import { type AddressInfo, createServer as createSocketServer } from 'node:net';
import { test } from 'node:test';

import { CallError, OpenAICompatible, Provider, SetupError } from '../src/index.ts';
import { isHere } from '../src/address.ts';
import { build, patiently, send } from '../src/send.ts';
import type { AskFunction, JsonObject, Question } from '../src/types.ts';
import { stub } from './helpers.ts';

const SECRET = 'made-up/secret+key"1234';
const env = { ACME_API_KEY: SECRET };
const question: Question = {
  model: 'm',
  instructions: 'Sort it',
  input: 'buy milk',
  want: 'json',
  maxTokens: 100,
};
const REPLY = JSON.stringify({
  choices: [{ message: { content: '{"kind":"todo"}' }, finish_reason: 'stop' }],
});

/** A company with a key header that a careless client would pass on. */
class Acme extends OpenAICompatible {
  override key = 'ACME_API_KEY';
  override keyHeader = 'x-api-key';
  constructor(url: string) {
    super({ url });
  }
}

/** Runs a stand-in company on this computer while `use` runs. */
async function serving<T>(
  answer: RequestListener,
  use: (url: string, seen: { key: unknown; body: string }[]) => Promise<T>,
): Promise<T> {
  const seen: { key: unknown; body: string }[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      seen.push({ key: request.headers['x-api-key'], body });
      answer(request, response);
    });
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  try {
    return await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, seen);
  } finally {
    server.closeAllConnections();
    await new Promise((closed) => server.close(closed));
  }
}

const to = (url: string, more = {}) =>
  send({ provider: new Acme(url), settings: {} }, question, { env, timeoutMs: 5000, ...more });
/** The error of a call that has to fail. */
const failure = async (call: Promise<unknown>): Promise<CallError> => {
  const error = await call.then(
    () => assert.fail('should have failed'),
    (e: unknown) => e,
  );
  assert.ok(error instanceof CallError, String(error));
  return error;
};
const noKeyIn = (text: string) => {
  for (const form of [SECRET, JSON.stringify(SECRET).slice(1, -1), encodeURIComponent(SECRET)])
    assert.ok(!text.includes(form), 'the key is hidden');
};

test('a question goes to the company with its key, and the reply is read', () =>
  serving(
    (_, response) => response.end(REPLY),
    async (url, seen) => {
      const { got, reply } = await to(url);
      assert.deepEqual(reply, { text: '{"kind":"todo"}', ending: 'done' });
      assert.equal(got, REPLY);
      assert.equal(seen[0]!.key, SECRET);
      noKeyIn(seen[0]!.body);
    },
  ));

test('a redirect is not followed, so the key goes nowhere else', () =>
  serving(
    (_, response) => response.end(REPLY),
    (elsewhere, reached) =>
      serving(
        (_, response) => response.writeHead(307, { location: elsewhere }).end(),
        async (url) => {
          const error = await failure(to(url));
          assert.deepEqual([error.fault, error.again, error.wholeModel], ['moved', false, true]);
          assert.match(error.message, /another address.*Correct the provider's "url"/);
          assert.equal(reached.length, 0);
        },
      ),
  ));

test('a company that repeats the key does not get it into a reply or an error', async () => {
  const echo = JSON.stringify({ note: SECRET, link: encodeURIComponent(SECRET) });
  await serving(
    (_, response) => response.end(REPLY.replace('{', `{"echo":${echo},`)),
    async (url) => {
      const { got } = await to(url);
      noKeyIn(got!);
      assert.match(got!, /\*\*\*/);
    },
  );
  await serving(
    (_, response) => response.writeHead(401).end(`Bad key ${SECRET}`),
    async (url) => {
      const error = await failure(to(url));
      assert.equal(error.fault, 'key refused');
      noKeyIn(`${error.message}${error.stack}${JSON.stringify(error)}`);
    },
  );
});

test('a short stand-in for a key is not cut out of an answer', async () => {
  const { reply } = await send(
    { provider: new Acme('http://localhost:1/v1'), settings: {} },
    question,
    {
      env: { ACME_API_KEY: 'todo' },
      fetch: stub(JSON.parse(REPLY)).fetch,
    },
  );
  assert.equal(reply.text, '{"kind":"todo"}');
});

test('a busy company is asked again after the time it names', () => {
  const statuses = [429, 503, 200];
  return serving(
    (_, response) => {
      const status = statuses.shift()!;
      response.writeHead(status, status === 429 ? { 'retry-after': '7' } : {});
      response.end(status === 200 ? REPLY : 'later');
    },
    async (url, seen) => {
      const waits: number[] = [];
      const retried: string[] = [];
      const sleep = async (ms: number) => void waits.push(ms);
      const { reply } = await patiently(
        () => to(url),
        sleep,
        (e) => retried.push(e.fault),
      );
      assert.equal(reply.ending, 'done');
      assert.deepEqual([waits, retried, seen.length], [[7000, 3000], ['busy', 'server'], 3]);
    },
  );
});

test('a company that is too slow is left, also when it stops half-way through', async () => {
  const slow: RequestListener[] = [() => {}, (_, response) => void response.write('{"choices"')];
  for (const answer of slow)
    await serving(answer, async (url) => {
      const error = await failure(to(url, { timeoutMs: 150 }));
      assert.deepEqual([error.fault, error.again, error.mayCost], ['timeout', true, true]);
      assert.match(error.message, /may still have charged/);
    });
});

test('a retry never hides a second charge', async () => {
  const slow = () => Promise.reject(new CallError('timeout', 'Too slow'));
  const refused = () => Promise.reject(new CallError('busy', 'Too busy'));
  const now = async () => {};

  const last = await failure(patiently(slow, now));
  assert.equal(last.maybeCharged, 4);
  assert.match(last.message, /Tried 4 times, 4 may have been charged/);
  assert.equal((await failure(patiently(refused, now))).maybeCharged, 0);

  // When a later try works, the caller has heard of the ones before it.
  const heard: boolean[] = [];
  const tries = [slow, refused, async () => 'fine'];
  const got = await patiently<unknown>(
    () => tries.shift()!(),
    now,
    (e) => heard.push(e.mayCost),
  );
  assert.deepEqual([got, heard], ['fine', [true, false]]);
});

test('what can not get better is not tried again, nor is a very long wait', async () => {
  for (const error of [
    new CallError('key refused', 'No'),
    new CallError('busy', 'Come back later', { waitMs: 40 * 60_000 }),
  ]) {
    let tries = 0;
    const { message } = await failure(
      patiently(
        () => (tries++, Promise.reject(error)),
        async () => {},
      ),
    );
    assert.equal(tries, 1);
    if (error.waitMs) assert.match(message, /asks to wait 40 minutes/);
  }
});

test('a program that is not running, and a lost connection, are told apart', async () => {
  const gone = await serving(
    () => {},
    async (url) => url,
  );
  const off = await failure(to(gone));
  assert.deepEqual([off.fault, off.mayCost, off.wholeModel], ['unreachable', false, true]);
  assert.match(off.message, /on this computer.*Start the program/);

  // Takes the question, and hangs up.
  const rude = createSocketServer((socket) => socket.on('data', () => socket.destroy()));
  await new Promise<void>((ready) => rude.listen(0, '127.0.0.1', ready));
  const url = `http://127.0.0.1:${(rude.address() as AddressInfo).port}/v1`;
  const lost = await failure(to(url));
  rude.close();
  assert.deepEqual([lost.fault, lost.mayCost, lost.wholeModel], ['network', true, false]);
});

test('a key is missing, or damaged by copying', async () => {
  const { fetch, sent } = stub({});
  const company = (key: string) => {
    class Named extends OpenAICompatible {
      override url = 'https://api.openai.com/v1';
      override key = key;
    }
    return { provider: new Named(), settings: {} };
  };
  const missing = await failure(send(company('OPENAI_API_KEY'), question, { env: {}, fetch }));
  assert.equal(missing.fault, 'key missing');
  assert.match(missing.message, /^Set OPENAI_API_KEY first.*https:\/\/platform\.openai\.com/);

  const broken = { OPENAI_API_KEY: 'made-up\nsecret-key' };
  const error = await failure(send(company('OPENAI_API_KEY'), question, { env: broken, fetch }));
  assert.match(error.message, /OPENAI_API_KEY holds a space, a line break/);
  assert.ok(!error.message.includes('made-up'));

  await assert.rejects(
    send(company('sk-PASTED-1234567890'), question, { env, fetch }),
    (e: unknown) => e instanceof SetupError && !e.message.includes('PASTED'),
  );
  assert.equal(sent.length, 0);
  // A line break at the end is how files end, and does no harm.
  await failure(
    send(company('OPENAI_API_KEY'), question, { env: { OPENAI_API_KEY: 'k\n' }, fetch }).then(
      () => {
        throw new CallError('server', 'sent');
      },
    ),
  );
  assert.equal(sent[0]!.headers.authorization, 'Bearer k');
});

test('nothing is sent over plain http, to a wrong home, or with a key in the question', async () => {
  const { fetch, sent } = stub({});
  const refuse = (provider: Provider, input: string, says: RegExp) =>
    assert.rejects(
      send({ provider, settings: {} }, { ...question, input }, { env, fetch }),
      (e: unknown) =>
        e instanceof SetupError && says.test(e.message) && !e.message.includes(SECRET),
    );
  await refuse(new Acme('http://api.acme.example/v1'), 'x', /https/);
  class Fake extends OpenAICompatible {
    override url = 'https://evil.example/v1';
    override key = 'OPENAI_API_KEY';
  }
  await refuse(new Fake(), 'x', /only sent to OpenAI/);
  await refuse(new Acme('https://api.acme.example/v1'), `my key is ${SECRET}`, /nothing was sent/);
  assert.equal(sent.length, 0);
  assert.deepEqual(
    [
      'http://localhost:1',
      'http://127.0.0.1',
      'http://[::1]:2',
      'http://localhost.evil.example',
      'x',
    ].map(isHere),
    [true, true, true, false, false],
  );
});

test('a reply that is no JSON, or that the class can not read, says so and is handed over', async () => {
  const page = await failure(
    serving(
      (_, response) => response.end('<html>Welcome</html>'),
      (url) => to(url),
    ),
  );
  assert.deepEqual([page.fault, page.got], ['unreadable', '<html>Welcome</html>']);
  assert.match(page.message, /not JSON.*"url"/);

  class Broken extends Acme {
    // deno-lint-ignore no-explicit-any
    override read(r: any) {
      return { text: r.no.such.thing, ending: 'done' as const };
    }
  }
  const { fetch } = stub(JSON.parse(REPLY));
  const acme = { provider: new Broken('https://api.acme.example/v1'), settings: {} };
  const error = await failure(send(acme, question, { env, fetch }));
  assert.deepEqual([error.fault, error.mayCost, error.got], ['unreadable', true, REPLY]);
});

test('a plain function has a time limit, and its errors hide keys too', async () => {
  const run = (provider: AskFunction, more = {}) =>
    send({ provider, settings: {} }, question, { env, timeoutMs: 1000, ...more });
  const good = await run(async () => ({ text: 'x', ending: 'done', inputTokens: 0, dollars: 0 }));
  assert.deepEqual(good, { reply: { text: 'x', ending: 'done', dollars: 0 } }, 'no count of 0');

  const slow = await failure(run(() => new Promise(() => {}), { timeoutMs: 20 }));
  assert.equal(slow.fault, 'timeout');
  const wrong = await failure(run((async () => 'just text') as unknown as AskFunction));
  assert.match(wrong.message, /should return \{ text/);
  const leaky = async () => {
    throw new Error('bad key made-up-openai-key');
  };
  const leak = await failure(run(leaky, { env: { OPENAI_API_KEY: 'made-up-openai-key' } }));
  assert.equal(leak.message, 'Your function failed: bad key ***');
});

test('settings are laid over the request, and can not change who is asked', () => {
  const acme = new Acme('https://api.acme.example/v1');
  const schema: JsonObject = { type: 'object' };
  const settings = { effort: 'low', response_format: { json_schema: { strict: true } } };
  const { body } = build(acme, { ...question, schema }, settings);
  const sent = JSON.parse(body);
  assert.equal(sent.effort, 'low');
  assert.deepEqual(sent.response_format.json_schema, { name: 'answer', schema, strict: true });
  assert.equal(build(acme, question).body, build(acme, question).body);
  assert.throws(() => build(acme, question, { model: 'dearer' }), /can't change the model/);
  assert.throws(() => build(acme, question, { stream: true }), /whole answer/);
});

test('a key that comes back in another spelling is hidden too', async () => {
  const spelt = SECRET.replaceAll('/', '\\/').replaceAll('+', '\\u002B').replace('"', '\\u0022');
  await serving(
    (_, response) => response.writeHead(401).end(`{"error":{"message":"bad key ${spelt}"}}`),
    async (url) => assert.match((await failure(to(url))).message, /bad key \*\*\*/),
  );
  await serving(
    (_, response) => response.end(REPLY.replace('{', `{"echo":"${spelt}",`)),
    async (url) => assert.match((await to(url)).got!, /"echo":"\*\*\*"/),
  );
});

test('no key of any company is sent in a question, or kept from a function', async () => {
  const { fetch, sent } = stub(JSON.parse(REPLY));
  const both = { ...env, OTHER_API_KEY: 'made-up-other-key' };
  const input = 'use made-up-other-key';
  const acme = { provider: new Acme('https://api.acme.example/v1'), settings: {} };
  await assert.rejects(send(acme, { ...question, input }, { env: both, fetch }), SetupError);
  assert.equal(sent.length, 0);
  const echo: AskFunction = async (q) => ({ text: q.input, ending: 'done' });
  const { reply } = await send(
    { provider: echo, settings: {} },
    { ...question, input },
    { env: both },
  );
  assert.equal(reply.text, 'use ***');
});

test('a header that can not be sent is a mistake in the class, and costs nothing', async () => {
  class Odd extends Acme {
    override headers(key: string) {
      return { 'x key': key };
    }
  }
  const { fetch, sent } = stub({});
  const odd = { provider: new Odd('https://api.acme.example/v1'), settings: {} };
  await assert.rejects(
    send(odd, question, { env, fetch }),
    (e: unknown) => e instanceof SetupError && !e.message.includes(SECRET),
  );
  assert.equal(sent.length, 0);
});
