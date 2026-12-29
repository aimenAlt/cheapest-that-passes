import assert from 'node:assert/strict';
import process from 'node:process';
import { test } from 'node:test';

import { Provider } from '../src/index.ts';
import { build } from '../src/send.ts';
import { type Samples, testProvider } from '../src/testing.ts';
import type { JsonObject, Question, Reply } from '../src/types.ts';

/** A made-up company with a format of its own. */
class Acme extends Provider {
  url = 'https://api.acme.example/v1';
  override key = 'ACME_API_KEY';
  request(q: Question): { path: string; body: JsonObject } {
    return {
      path: '/generate',
      body: { model: q.model, system: q.instructions, prompt: q.input, limit: q.maxTokens },
    };
  }
  // deno-lint-ignore no-explicit-any
  read(r: any): Reply {
    return {
      text: r.output,
      ending: r.stop === 'limit' ? 'cut off' : 'done',
      inputTokens: r.in,
      outputTokens: r.out,
    };
  }
}
const samples: Samples = {
  good: {
    reply: { output: '{}', stop: 'end', in: 3, out: 2 },
    reads: { text: '{}', ending: 'done', inputTokens: 3, outputTokens: 2 },
  },
  'cut off': { reply: { output: '{', stop: 'limit' }, reads: { text: '{', ending: 'cut off' } },
};

test('a class that works passes', () => testProvider(new Acme(), samples));

test('a class that knows nothing of schemas has it put in the instructions', () => {
  const question = { model: 'm', instructions: 'Sort it', input: 'x', maxTokens: 9 };
  const schema = { type: 'object' };
  const built = build(new Acme(), { ...question, want: 'json', schema });
  assert.equal(built.schema, 'in the words');
  assert.match(JSON.parse(built.body).system, /^Sort it\n[^]*\{"type":"object"\}$/);
});

test('one line that copies OpenAI passes too', () =>
  testProvider(
    { url: 'https://api.acme.example/v1', key: 'ACME_API_KEY' },
    {
      good: {
        reply: { choices: [{ message: { content: '{}' }, finish_reason: 'stop' }] },
        reads: { text: '{}', ending: 'done' },
      },
      'cut off': {
        reply: { choices: [{ message: { content: '{' }, finish_reason: 'length' }] },
        reads: { text: '{', ending: 'cut off' },
      },
    },
  ));

test('each mistake in a class is named', () => {
  /** Acme, with something changed in what it sends. */
  const sending = (change: (body: JsonObject, q: Question) => JsonObject) =>
    new (class extends Acme {
      override request(q: Question) {
        const { path, body } = super.request(q);
        return { path, body: change(body, q) };
      }
    })();
  const wrong: [Provider, RegExp][] = [
    [sending((body) => ({ ...body, id: Math.random() })), /another request each time/],
    [sending((body) => ({ ...body, at: Date.now() })), /another request each time/],
    [sending(({ limit: _, ...body }) => body), /leaves out question.maxTokens.*money limit/],
    [sending((body) => ({ ...body, token: process.env.ACME_API_KEY! })), /key is in the request/],
    [
      sending((body, q) => ({ ...body, ...(q.thinking && { think: q.thinking !== 'off' }) })),
      /low and medium give the same request/,
    ],
    [
      new (class extends Acme {
        override headers() {
          return {};
        }
      })(),
      /headers\(key\) leaves the key out/,
    ],
  ];
  for (const [provider, says] of wrong)
    assert.throws(() => testProvider(provider, samples), says, String(says));
  assert.equal(process.env.ACME_API_KEY, undefined, 'the made-up key is gone again');
});

test('a wrong reading shows both, and the samples are checked too', () => {
  const { good, 'cut off': cutOff } = samples as Required<typeof samples>;
  const zero = { reply: good!.reply, reads: { ...good!.reads, inputTokens: 0 } };
  const other = { reply: good!.reply, reads: { ...good!.reads, inputTokens: 4 } };
  const check = (s: Samples) => () => testProvider(new Acme(), s);
  assert.throws(
    check({ good: other, cutOff: cutOff! }),
    /"good".*"inputTokens":3.*"inputTokens":4/,
  );
  assert.throws(check({ good: zero, cutOff: cutOff! }), /look free/);
  assert.throws(check({ good: good! }), /Add a sample that reads as "cut off"/);
});
