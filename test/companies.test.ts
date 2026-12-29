import assert from 'node:assert/strict';
import { test } from 'node:test';

import { COMPANIES, findProvider, toProvider } from '../src/companies.ts';
import { ask, CallError, OpenAICompatible, Provider, SetupError } from '../src/index.ts';
import { build, reread } from '../src/send.ts';
import { type Samples, testProvider } from '../src/testing.ts';
import type { Ending, JsonObject, ProviderLike, Question, Thinking } from '../src/types.ts';
import { stub } from './helpers.ts';

const ANSWER = '{"kind":"todo"}';
const schema: JsonObject = {
  type: 'object',
  properties: { kind: { type: 'string' } },
  required: ['kind'],
  additionalProperties: false,
};
const question: Question = {
  model: 'some-model',
  instructions: 'Sort it',
  input: 'buy milk',
  want: 'json',
  maxTokens: 100,
};
const provider = (company: string) => COMPANIES[company]!.provider;
/** What is sent, as JSON. */
// deno-lint-ignore no-explicit-any
const sentTo = (company: string, more: Partial<Question> = {}): any =>
  JSON.parse(build(provider(company), { ...question, ...more }).body);
const read = (company: string, reply: unknown) => reread(provider(company), JSON.stringify(reply));

// ---------- every company, with every kind of reply ----------

const chat = (finish_reason: string, content: unknown, usage?: object, message = {}) => ({
  choices: [{ message: { role: 'assistant', content, ...message }, finish_reason }],
  ...(usage && { usage }),
});
const good = { text: ANSWER, ending: 'done' as const };

/** OpenAI's format. Thinking and cached tokens are inside the two totals. */
const CHAT: Samples = {
  good: {
    reply: chat('stop', ANSWER, { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }),
    reads: { ...good, inputTokens: 10, outputTokens: 5 },
  },
  'cut off': {
    reply: chat('length', '{"ki', { prompt_tokens: 10, completion_tokens: 100, total_tokens: 110 }),
    reads: { text: '{"ki', ending: 'cut off', inputTokens: 10, outputTokens: 100 },
  },
  refused: {
    reply: chat('content_filter', '', { prompt_tokens: 10, completion_tokens: 1 }),
    reads: { text: '', ending: 'refused', inputTokens: 10, outputTokens: 1 },
  },
  cached: {
    reply: chat('stop', ANSWER, {
      prompt_tokens: 1000,
      completion_tokens: 5,
      total_tokens: 1005,
      prompt_tokens_details: { cached_tokens: 900 },
    }),
    reads: { ...good, inputTokens: 1000, outputTokens: 5 },
  },
  thinking: {
    reply: chat('stop', ANSWER, {
      prompt_tokens: 10,
      completion_tokens: 45,
      total_tokens: 55,
      completion_tokens_details: { reasoning_tokens: 40 },
    }),
    reads: { ...good, inputTokens: 10, outputTokens: 45 },
  },
  'no counts': { reply: chat('stop', ANSWER), reads: good },
};
const said = {
  reply: chat('stop', null, undefined, { refusal: 'I can not help' }),
  reads: { text: 'I can not help', ending: 'refused' as const },
};

const SAMPLES: Record<string, Samples> = {
  openai: { ...CHAT, 'refused in words': said },
  xai: {
    ...CHAT,
    'refused in words': said,
    // Its own example: 94 tokens of thinking are only in the total.
    thinking: {
      reply: chat('stop', ANSWER, {
        prompt_tokens: 32,
        completion_tokens: 9,
        total_tokens: 135,
        completion_tokens_details: { reasoning_tokens: 94 },
      }),
      reads: { ...good, inputTokens: 32, outputTokens: 103 },
    },
    'says its cost': {
      reply: chat('stop', ANSWER, { cost_in_usd_ticks: 25_000_000 }),
      reads: { ...good, dollars: 0.0025 },
    },
  },
  mistral: {
    ...CHAT,
    'cut off by the model': {
      reply: chat('model_length', '{'),
      reads: { text: '{', ending: 'cut off' },
    },
    'thinking in blocks': {
      reply: chat('stop', [
        { type: 'thinking', thinking: [{ type: 'text', text: 'hmm {' }] },
        { type: 'text', text: ANSWER },
      ]),
      reads: good,
    },
  },
  deepseek: {
    ...CHAT,
    cached: {
      reply: chat('stop', ANSWER, {
        prompt_tokens: 1000,
        prompt_cache_hit_tokens: 900,
        prompt_cache_miss_tokens: 100,
        completion_tokens: 5,
      }),
      reads: { ...good, inputTokens: 1000, outputTokens: 5 },
    },
  },
  groq: CHAT,
  openrouter: {
    ...CHAT,
    'says its cost': {
      reply: chat('stop', ANSWER, { prompt_tokens: 10, completion_tokens: 5, cost: 0.0012 }),
      reads: { ...good, inputTokens: 10, outputTokens: 5, dollars: 0.0012 },
    },
    'your own key behind it': {
      reply: chat('stop', ANSWER, {
        prompt_tokens: 10,
        completion_tokens: 5,
        cost: 0,
        is_byok: true,
      }),
      reads: { ...good, inputTokens: 10, outputTokens: 5 },
    },
  },
  ollama: CHAT,
  anthropic: {
    good: {
      reply: {
        content: [{ type: 'text', text: ANSWER }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 10, output_tokens: 5 },
      },
      reads: { ...good, inputTokens: 10, outputTokens: 5 },
    },
    'cut off': {
      reply: {
        content: [{ type: 'text', text: '{' }],
        stop_reason: 'max_tokens',
        usage: { input_tokens: 10, output_tokens: 100 },
      },
      reads: { text: '{', ending: 'cut off', inputTokens: 10, outputTokens: 100 },
    },
    'no room left': {
      reply: { content: [], stop_reason: 'model_context_window_exceeded' },
      reads: { text: '', ending: 'cut off' },
    },
    refused: {
      reply: {
        content: [],
        stop_reason: 'refusal',
        usage: { input_tokens: 10, output_tokens: 1 },
      },
      reads: { text: '', ending: 'refused', inputTokens: 10, outputTokens: 1 },
    },
    // What was cached is not in input_tokens.
    cached: {
      reply: {
        content: [{ type: 'text', text: ANSWER }],
        stop_reason: 'end_turn',
        usage: {
          input_tokens: 50,
          cache_read_input_tokens: 100_000,
          cache_creation_input_tokens: null,
          output_tokens: 5,
        },
      },
      reads: { ...good, inputTokens: 100_050, outputTokens: 5 },
    },
    thinking: {
      reply: {
        content: [
          { type: 'thinking', thinking: 'hmm {', signature: 'x' },
          { type: 'text', text: ANSWER },
        ],
        stop_reason: 'end_turn',
        usage: {
          input_tokens: 10,
          output_tokens: 45,
          output_tokens_details: { thinking_tokens: 40 },
        },
      },
      reads: { ...good, inputTokens: 10, outputTokens: 45 },
    },
    'the schema was not kept to': {
      reply: { content: [{ type: 'text', text: 'Hm' }], stop_reason: 'schema_enforcement_failed' },
      reads: { text: 'Hm', ending: 'done' },
    },
    'no counts': {
      reply: { content: [{ type: 'text', text: ANSWER }], stop_reason: 'end_turn' },
      reads: good,
    },
  },
  google: {
    good: {
      reply: {
        candidates: [{ content: { parts: [{ text: ANSWER }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
      },
      reads: { ...good, inputTokens: 10, outputTokens: 5 },
    },
    // Thinking used it all up. A count of 0 is left out.
    'cut off': {
      reply: {
        candidates: [{ finishReason: 'MAX_TOKENS' }],
        usageMetadata: { promptTokenCount: 10, thoughtsTokenCount: 100, totalTokenCount: 110 },
      },
      reads: { text: '', ending: 'cut off', inputTokens: 10, outputTokens: 100 },
    },
    refused: {
      reply: { candidates: [{ finishReason: 'SAFETY' }] },
      reads: { text: '', ending: 'refused' },
    },
    'refused before it began': {
      reply: { promptFeedback: { blockReason: 'OTHER' }, usageMetadata: { promptTokenCount: 10 } },
      reads: { text: '', ending: 'refused', inputTokens: 10 },
    },
    // The total says that nothing was written.
    'refused, and its cost is known': {
      reply: {
        promptFeedback: { blockReason: 'SAFETY' },
        usageMetadata: { promptTokenCount: 50, totalTokenCount: 50 },
      },
      reads: { text: '', ending: 'refused', inputTokens: 50, outputTokens: 0 },
    },
    'stopped by a guard': {
      reply: { candidates: [{ finishReason: 'MODEL_ARMOR' }] },
      reads: { text: '', ending: 'refused' },
    },
    cached: {
      reply: {
        candidates: [{ content: { parts: [{ text: ANSWER }] }, finishReason: 'STOP' }],
        usageMetadata: {
          promptTokenCount: 1000,
          cachedContentTokenCount: 900,
          candidatesTokenCount: 5,
        },
      },
      reads: { ...good, inputTokens: 1000, outputTokens: 5 },
    },
    // Its thinking is counted apart, and can come as text.
    thinking: {
      reply: {
        candidates: [
          {
            content: { parts: [{ text: 'hmm {', thought: true }, { text: ANSWER }] },
            finishReason: 'STOP',
          },
        ],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 40 },
      },
      reads: { ...good, inputTokens: 10, outputTokens: 45 },
    },
    'no counts': {
      reply: {
        candidates: [{ content: { parts: [{ text: ANSWER }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 10 },
      },
      reads: { ...good, inputTokens: 10 },
    },
  },
};

for (const [company, { title, keyPage }] of Object.entries(COMPANIES)) {
  const kinds = ['good', 'cut off', 'refused', 'cached', 'thinking', 'no counts'];
  test(`${title} passes the test for a class`, () => {
    for (const kind of kinds) assert.ok(SAMPLES[company]![kind], `needs a sample: ${kind}`);
    testProvider(provider(company), SAMPLES[company]!);
  });

  test(`${title}: one question goes out and comes back, with the key only in a header`, async () => {
    const { sent, fetch } = stub(SAMPLES[company]!.good!.reply);
    const { key } = provider(company);
    const env = key ? { [key]: 'a-made-up-key' } : {};
    const entry = { model: `${company}:some-model`, settings: { extra: 1 } };
    const reply = await ask(
      entry,
      { instructions: 'Sort it', input: 'buy milk', schema },
      { env, fetch },
    );
    assert.deepEqual(
      [reply.json, reply.inputTokens, reply.outputTokens],
      [{ kind: 'todo' }, 10, 5],
    );
    const { url, headers, body } = sent[0]!;
    assert.match(body, /"extra":1/);
    assert.equal(JSON.stringify(headers).includes('a-made-up-key'), key !== undefined);
    assert.ok(!`${url}${body}`.includes('a-made-up-key'));
    assert.equal(keyPage !== undefined, key !== undefined, 'says where to get a key');
  });

  test(`${title}: an ending it has never heard of is not an answer`, () => {
    const odd = JSON.stringify(SAMPLES[company]!.good!.reply).replace(
      /"(stop|end_turn|STOP)"/,
      '"brand_new_word"',
    );
    assert.equal(reread(provider(company), odd).ending, 'failed' satisfies Ending);
    assert.equal(read(company, {}).ending, 'failed');
  });
}

// ---------- what is special about each ----------

test('the schema is sent where it is taken, and else written in the instructions', () => {
  for (const company of Object.keys(COMPANIES)) {
    const use = build(provider(company), { ...question, schema }).schema;
    assert.equal(use, company === 'deepseek' ? 'in the words' : 'sent', company);
  }
  assert.deepEqual(sentTo('deepseek', { schema }).response_format, { type: 'json_object' });
});

test('OpenAI is asked for a promise only when the schema allows one', () => {
  const strict = (s: JsonObject) =>
    sentTo('openai', { schema: s }).response_format.json_schema.strict;
  assert.equal(strict(schema), true);
  assert.equal(
    strict({
      ...schema,
      properties: { list: { type: 'array', items: schema } },
      required: ['list'],
    }),
    true,
  );
  assert.equal(strict({ ...schema, required: [] }), undefined, 'a field may be left out');
  assert.equal(strict({ type: 'object', properties: {} }), undefined, 'more fields may be added');
  const loose = { type: ['object', 'null'] };
  assert.equal(strict({ ...schema, properties: { kind: loose } }), undefined, 'a loose object');
  assert.equal(
    strict({ ...schema, properties: { kind: { type: 'string', pattern: 'x' } } }),
    undefined,
  );
  assert.equal(sentTo('openai').store, false, 'nothing is kept there');
});

test('OpenRouter must pick a company that can do what is asked', () => {
  assert.deepEqual(sentTo('openrouter', { schema }).provider, { require_parameters: true });
  assert.deepEqual(sentTo('openrouter', { thinking: 'low' }).provider, {
    require_parameters: true,
  });
  assert.equal(sentTo('openrouter').provider, undefined);
});

test('the longest answer has the name each company wants', () => {
  const newer = ['openai', 'xai', 'groq'];
  for (const company of Object.keys(COMPANIES).filter((c) => c !== 'google')) {
    const name = newer.includes(company) ? 'max_completion_tokens' : 'max_tokens';
    assert.equal(sentTo(company)[name], 100, company);
  }
  assert.equal(sentTo('google').generationConfig.maxOutputTokens, 100);
  const past = Object.keys(COMPANIES).filter((c) => provider(c).thinksPastLimit);
  assert.deepEqual(past, ['xai'], 'only xAI says that thinking is not in the limit');
});

test('one word for thinking becomes the words of each company', () => {
  const same = { off: 'none', low: 'low', medium: 'medium', high: 'high' };
  for (const company of ['openai', 'xai', 'mistral', 'groq', 'openrouter', 'ollama'])
    for (const [level, theirs] of Object.entries(same))
      assert.equal(sentTo(company, { thinking: level as Thinking }).reasoning_effort, theirs);

  const claude = (thinking: Thinking, model = 'claude-haiku-5-5') => {
    const body = sentTo('anthropic', { thinking, model, schema });
    return [body.thinking.type, body.output_config.effort, body.output_config.format.type];
  };
  assert.deepEqual(claude('off'), ['disabled', undefined, 'json_schema']);
  assert.deepEqual(claude('off', 'claude-sonnet-5-5'), ['between_tools', undefined, 'json_schema']);
  assert.deepEqual(claude('high'), ['adaptive', 'high', 'json_schema']);

  const deepseek = (thinking: Thinking) => {
    const body = sentTo('deepseek', { thinking });
    return [body.thinking.type, body.reasoning_effort];
  };
  assert.deepEqual(deepseek('off'), ['disabled', undefined]);
  assert.deepEqual(deepseek('low'), ['enabled', 'low']);
  assert.throws(() => deepseek('medium'), /"off", "low" or "high"/);

  const gemini = (thinking: Thinking, model: string) =>
    sentTo('google', { thinking, model }).generationConfig.thinkingConfig;
  assert.deepEqual(gemini('low', 'gemini-3-flash'), { thinkingLevel: 'LOW' });
  assert.deepEqual(gemini('off', 'gemini-2.5-flash'), { thinkingBudget: 0 });
  assert.throws(() => gemini('off', 'gemini-3-flash'), /can't stop thinking.*MINIMAL/);
  assert.throws(() => gemini('low', 'gemini-2.5-flash'), /thinkingBudget/);

  const line = toProvider({ url: 'https://api.acme.example/v1' }) as Provider;
  assert.throws(() => build(line, { ...question, thinking: 'low' }), /"settings"/);
});

test('a company that breaks off half-way is asked again, and is no wrong answer', () => {
  const broken = {
    openrouter: chat('error', ''),
    deepseek: chat('insufficient_system_resource', '{'),
    openai: { error: { message: 'upstream went away' } },
  };
  for (const [company, reply] of Object.entries(broken))
    assert.throws(
      () => read(company, reply),
      (e: unknown) => e instanceof CallError && e.fault === 'server' && e.again && e.mayCost,
      company,
    );
});

// ---------- your own ----------

test('an unknown company lists the ones there are', async () => {
  await assert.rejects(ask('acme:x', { instructions: '', input: '' }), /openai.*google/);
});

test('a provider can be a class, one line, or a function', async () => {
  class Acme extends OpenAICompatible {
    override url = 'https://api.acme.example/v1';
  }
  const providers = {
    class: new Acme(),
    line: { url: 'https://api.acme.example/v1' },
    code: async () => ({ text: ANSWER, ending: 'done' as const }),
  };
  for (const name of Object.keys(providers)) {
    const reply = await ask(
      `${name}:x`,
      { instructions: '', input: { any: 'JSON' } },
      { providers, fetch: stub(CHAT.good!.reply).fetch },
    );
    assert.deepEqual(reply.json, { kind: 'todo' }, name);
  }
});

test('one line takes another header for the key, and a schema in words', () => {
  const line = toProvider({
    url: 'https://mine.example/openai/v1/',
    key: 'MINE_API_KEY',
    keyHeader: 'api-key',
    schema: false,
  }) as Provider;
  assert.deepEqual(line.headers('k'), { 'api-key': 'k' });
  const { url, schema: use } = build(line, { ...question, schema });
  assert.equal(url, 'https://mine.example/openai/v1/chat/completions');
  assert.equal(use, 'in the words');
});

test('a class with its own copy of this package works too', () => {
  const foreign = {
    url: 'https://api.acme.example',
    request: () => ({ path: '/', body: {} }),
    read: () => good,
    headers: () => ({}),
  };
  assert.equal(toProvider(foreign), foreign);
});

test('a job file can not send the key of a built-in company elsewhere', () => {
  const to = (url: string) => () => toProvider({ url, key: 'OPENAI_API_KEY' });
  assert.throws(to('https://evil.example/v1'), /only sent to OpenAI/);
  assert.throws(to('https://api.openai.com.evil.example/v1'), /only sent to OpenAI/);
  assert.throws(to('https://evilapi.openai.com/v1'), /only sent to OpenAI/);
  assert.doesNotThrow(to('https://eu.api.openai.com/v1'), 'its own region');
});

test('a mistake in a provider is named, and a pasted key is never repeated', () => {
  const secret = 'sk-PASTED-1234567890';
  const wrong: [unknown, RegExp][] = [
    [{ url: 'https://x.example/v1', key: secret }, /name of an environment variable/],
    [
      { url: 'https://x.example/v1', key: 'AKIAPASTED1234567890' },
      /name of an environment variable/,
    ],
    [{ url: 'https://x.example/v1', apiKey: secret }, /"apiKey" is not a setting/],
    [{ url: `https://x.example/v1?key=${secret}` }, /only an address and a path/],
    [{ url: `https://${secret}@x.example/v1` }, /only an address and a path/],
    [{ url: 'http://x.example/v1' }, /https/],
    [{ url: 'x.example/v1' }, /full address/],
    [{ key: 'ACME_API_KEY' }, /full address/],
    [{ url: 'https://x.example/v1/chat/completions' }, /stop before the last part/],
    [class Acme extends OpenAICompatible {}, /Write "new"/],
    ['https://x.example/v1', /\{ url, key \}/],
  ];
  for (const [like, says] of wrong)
    assert.throws(
      () => findProvider('acme:x', { acme: like as ProviderLike }),
      (e: unknown) =>
        e instanceof SetupError && says.test(e.message) && !e.message.includes('PASTED'),
      String(says),
    );
  assert.throws(
    () => findProvider('openai:x', { openai: { url: 'https://x.example' } }),
    /built in/,
  );
});
