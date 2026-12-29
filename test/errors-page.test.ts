/** Makes each message on the page "When something goes wrong" happen, so that its words stay true. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { CallError, type Fault } from '../src/errors.ts';
import { ready } from '../src/job.ts';
import * as report from '../src/report.ts';
import { callsFor, openEnded, run } from '../src/run.ts';
import { send } from '../src/send.ts';
import type { Job, JsonObject, ProviderLike, Question, Reply, Thinking } from '../src/types.ts';
import { runFile, says } from './helpers.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const page = readFileSync(join(root, 'docs/when-something-goes-wrong.md'), 'utf8');
/** The messages on the page, by the part they are in. */
const parts = page
  .split(/^## /m)
  .slice(1)
  .map((part) => [...part.matchAll(/^### (.*)$/gm)].map((m) => m[1]!));

/** Every message has to be on the page, and everything on the page has to be a message. */
function compare(shown: string[], happened: string[]) {
  for (const words of shown)
    assert.ok(
      happened.some((m) => m.includes(words)),
      `nothing says: ${words}\nThere is:\n${happened.join('\n')}`,
    );
  for (const message of happened)
    assert.ok(
      shown.some((words) => message.includes(words)),
      `not on the page: ${message}`,
    );
}

const words = async (act: () => unknown): Promise<string> => {
  try {
    await act();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error(`Nothing went wrong in ${act}`);
};

const SECRET = 'made-up-secret-7';
const env = { OPENAI_API_KEY: SECRET };
const cases = [{ input: 'a', expect: { b: 1 } }];
const JOB: Job = { instructions: 'x', models: ['openai:gpt-6-luna'], cases };

async function cli(files: Record<string, unknown>, args: string[], keys = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'wrong-'));
  for (const [name, text] of Object.entries(files))
    writeFileSync(join(dir, name), typeof text === 'string' ? text : JSON.stringify(text));
  return (await runFile(join(root, 'src/cli.ts'), args, dir, keys)).out;
}
const GO = ['--yes', '--max-dollars', '1'];

test('before anything is sent', async () => {
  const elsewhere = join(mkdtempSync(join(tmpdir(), 'elsewhere-')), 'cases.json');
  writeFileSync(elsewhere, '[]');
  const wrong: Partial<Job>[] = [
    { models: [] },
    { models: ['gpt-6-luna'] },
    { models: [{ model: 'openai:gpt-6-luna', temperature: 0 } as never] },
    { grade: { sumary: 'filled' } },
    { grade: { b: 'ignore' } },
    { cases: [{ input: 'a', expect: { b: 1 }, wrong: [{ b: 1, c: 2 }] }] },
    { cases: [...cases, { input: 'a', expect: { b: 1 }, unseen: true }] },
    { providers: { a: { url: 'https://a.example', key: 'sk-made-up' } }, models: ['a:b'] },
    { providers: { a: { url: 'http://a.example' } }, models: ['a:b'] },
    { providers: { a: { url: 'https://a.example', key: 'OPENAI_API_KEY' } }, models: ['a:b'] },
    { cases: elsewhere },
  ];
  /** A class that sends this, and asks what a question can cost. */
  const sending = (body: () => JsonObject) => () => {
    const like = { ...broken, request: () => ({ path: '/x', body: body() }) } as ProviderLike;
    const models = [{ model: 'a:b', price: { input: 1, output: 1 } }];
    return [...openEnded(callsFor(ready({ ...JOB, providers: { a: like }, models }))).values()][0];
  };
  const far = {
    ...JOB,
    providers: { a: { url: 'https://a.example', key: 'A_API_KEY' } },
    models: [{ model: 'a:b', price: { input: 1, output: 1 } }],
  };
  const OLD = { 'package.json': { type: 'commonjs' }, 'job.ts': "import 'node:fs';" };
  // Deno reads every job.ts as a module.
  const page = parts[0]!.filter((m) => !('Deno' in globalThis && m.includes('old kind')));
  compare(page, [
    await words(sending(() => ({ t: Math.random() }))),
    sending(() => ({}))()!,
    ...(await Promise.all(wrong.map((w) => words(() => ready({ ...JOB, ...w }))))),
    ...(await Promise.all([
      cli({}, ['job.json']),
      cli({ 'job.json': '{ "models": ' }, ['job.json']),
      cli({ 'job.json': JOB }, ['job.json']),
      cli({ 'job.json': { ...JOB, models: ['openai:brand-new'] } }, ['job.json', ...GO], env),
      cli({ 'job.ts': "import 'cheapest-that-passes';" }, ['job.ts']),
      cli({ 'job.json': JOB }, ['job.json', '--yes']),
      cli({ 'job.json': far }, ['job.json', ...GO], { A_API_KEY: SECRET }),
      cli({ 'job.ts': "import './nope.ts';" }, ['job.ts']),
      ...('Deno' in globalThis ? [] : [cli(OLD, ['job.ts'])]),
    ])),
    await words(() => ask({ input: `My key is ${SECRET}` })),
    await words(() =>
      ask({ thinking: 'low' }, undefined, { url: 'https://a.example', key: 'A_API_KEY' }),
    ),
  ]);
});

/** One question to OpenAI, or to another, with a stand-in for the network. */
async function ask(
  more: Partial<Question> = {},
  net: () => Promise<Response> = async () => new Response('{}'),
  who: ProviderLike | 'openai' | 'ollama' = 'openai',
) {
  const { model = 'gpt-6-luna', ...rest } = more;
  const name = typeof who === 'string' ? who : 'own';
  const job = ready({
    ...JOB,
    models: [`${name}:${model}`],
    ...(typeof who !== 'string' && { providers: { own: who } }),
  });
  const question = {
    model,
    instructions: 'x',
    input: 'a',
    want: 'json' as const,
    maxTokens: 100,
    ...rest,
  };
  return send(job.models[0]!, question, { env, fetch: net as typeof fetch });
}

test('while it asks', async () => {
  const status =
    (code: number, said = 'no') =>
    () =>
      Promise.resolve(new Response(said, { status: code }));
  const fails = (error: Error) => () => Promise.reject(error);
  const lost = (code: string) => fails(Object.assign(new Error('x'), { cause: { code } }));
  const thinking: Thinking = 'high';
  // Typed by fault, so that a new kind of fault has to be added here, and then to the page.
  const faults: Record<Fault, (() => Promise<unknown>)[]> = {
    // The preview says it first, in other words. See above.
    'key missing': [],
    'key refused': [() => ask({}, status(401))],
    'no credit': [() => ask({}, status(402))],
    'no such model': [
      () => ask({ model: 'gpt-7' }, status(404)),
      () => ask({ model: 'llama3.2' }, status(404), 'ollama'),
    ],
    'schema refused': [() => ask({ schema: { type: 'object' } }, status(400, 'bad schema'))],
    'thinking refused': [() => ask({ thinking }, status(400, 'reasoning_effort is wrong'))],
    moved: [() => ask({}, status(302))],
    unreachable: [() => ask({}, lost('ENOTFOUND')), () => ask({}, lost('ECONNREFUSED'), 'ollama')],
    'too long': [() => ask({}, status(413))],
    'bad request': [() => ask({}, status(400))],
    'bad answer': [() => ask({}, status(400, 'json_validate_failed'))],
    busy: [() => ask({}, status(429))],
    timeout: [
      () => ask({}, status(504)),
      () => ask({}, fails(Object.assign(new Error('x'), { name: 'TimeoutError' }))),
    ],
    network: [() => ask({}, lost('ECONNRESET'))],
    server: [() => ask({}, status(500))],
    unreadable: [() => ask({}, async () => new Response('{"choices":[{"message":5}]}'), broken)],
    'your function': [
      () =>
        ask({}, undefined, async () => {
          throw new Error('x');
        }),
    ],
  };
  const happened: string[] = [];
  for (const [fault, acts] of Object.entries(faults))
    for (const act of acts) {
      const error = await act().then(
        () => assert.fail(`${fault} did not fail`),
        (e: unknown) => e as CallError,
      );
      assert.equal(error.fault, fault, error.message);
      happened.push(error.message);
    }

  const all = { ...JOB, cases: ['a', 'b', 'c'].map((input) => ({ input, expect: { b: 1 } })) };
  const failing = { ...all, providers: { mine: async () => assert.fail('x') }, models: ['mine:x'] };
  const { trouble } = await run(failing, { maxDollars: 1, sleep: async () => {} });
  happened.push(trouble[0]!.message);

  // It answers with far more than it may.
  const long = { ...says({ b: 1 }), outputTokens: 1e6 };
  const careless = await run(
    {
      ...JOB,
      providers: {
        own: {
          ...broken,
          request: (q) => ({ path: '/x', body: { max: q.maxTokens } }),
          read: () => long,
        } as ProviderLike,
      },
      models: [{ model: 'own:x', price: { input: 1, output: 1 } }],
    },
    { maxDollars: 1, fetch: async () => new Response('{}') },
  );
  happened.push(careless.trouble[0]!.message);

  const own = `export default {
    instructions: 'x', cases: [{ input: 'a', expect: { b: 1 } }], models: [{ model: 'mine:x', price: { input: 9999, output: 9999 } }, 'mine:y'],
    providers: { mine: async () => ({ text: '{"b":1}', ending: 'done' }) },
  };`;
  const two = `export default {
    instructions: 'x', cases: [{ input: 'a', expect: { b: 1 } }, { input: 'b', expect: { b: 1 } }], maxTokens: 10,
    models: [{ model: 'mine:x', price: { input: 500, output: 500 } }],
    providers: { mine: async () => ({ text: '{"b":1}', ending: 'done' }) },
  };`;
  const said = [
    await cli({ 'job.ts': own }, ['job.ts', ...GO]),
    // Only one of these fits.
    await cli({ 'job.ts': two }, ['job.ts', ...GO]),
  ].join('\n');
  happened.push(
    ...said.split('\n').filter((l) => /^(Stopped|Nobody|mine:x: One question)/.test(l)),
  );
  happened.push(await cli({ 'job.json': JOB, 'job.answers.jsonl': 'hello' }, ['job.json']));
  compare(parts[1]!, happened);
});

const broken: ProviderLike = {
  url: 'https://a.example',
  request: () => ({ path: '/x', body: { a: 1 } }),
  read: () => assert.fail('x'),
  headers: () => ({}),
};

test('in the report', async () => {
  const good = says({ b: 1 });
  let turn = 0;
  const answers: Record<string, () => Reply> = {
    good: () => good,
    'also-good': () => good,
    'cut-off': () => ({ ...good, ending: 'cut off' }),
    refuses: () => ({ ...good, ending: 'refused' }),
    words: () => ({ ...good, text: 'Hello' }),
    wrong: () => says({ b: 2 }),
    changes: () => (turn++ ? good : says({ b: 2 })),
  };
  const price = { input: 1, output: 1 };
  const said = async (models: string[], more: Partial<Job> = {}, maxDollars = 1) => {
    const job: Job = {
      ...JOB,
      providers: { mine: async ({ model }) => answers[model]!() },
      models: models.map((m) => ({ model: `mine:${m}`, price })),
      ...more,
    };
    const result = await run(job, { maxDollars });
    return { notes: report.notes(result.rows), end: report.sentence(result), result };
  };
  // The cheaper one says the opposite each time.
  const turned: Partial<Job> = {
    pass: 1,
    providers: {
      mine: async ({ model, input }) => says({ b: (input === 'a') === (model === 'dear') }),
    },
    models: [
      { model: 'mine:dear', price: { input: 9, output: 9 } },
      { model: 'mine:cheap', price },
    ],
    cases: ['a', 'c'].map((input) => ({ input, expect: { b: input === 'a' } })),
    fixes: [{ name: 'turn', apply: ({ b }) => ({ b: !b }) }],
  };
  const breaks = { name: 'x', apply: () => ({ b: 3 }) };
  const part = { name: 'y', apply: (a: { b: number }) => ({ ...a, b: 1 }) };
  const { result } = await said(['good'], { fixes: [breaks] });
  const both = [{ input: 'a', expect: { b: 1, c: 1 } }];
  const helped = await said(['wrong'], { fixes: [part], cases: both });
  const stops = { grade: { b: (b: number) => (b === 1 ? true : assert.fail('x')) } };
  compare(parts[2]!, [
    ...(await said(['cut-off', 'refuses', 'words'])).notes.split('\n'),
    (await said(['changes'], { repeat: 2 })).notes,
    (await said(['good'])).end,
    (await said([], { models: ['mine:good'] })).end,
    (await said(['words'])).end,
    (await said(['good'], {}, 0)).end,
    report.rows((await said(['good', 'also-good'])).result.rows),
    (await said([], turned)).end,
    report.fixes(result.fixes),
    report.fixes(helped.result.fixes),
    (await said(['wrong'], stops)).notes,
  ]);
});
