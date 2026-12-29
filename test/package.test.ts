/** The whole way a person goes, with the package as it would be published. No network is used. */
import assert from 'node:assert/strict';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { runFile, runProgram, standIn } from './helpers.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const SECRET = 'made-up-secret-7';
const GO = ['--yes', '--max-dollars', '1'];
const folder = (name: string) => mkdtempSync(join(tmpdir(), `${name}-`));
/** npm and npx, kept away from the network and from this computer's own cache. */
const NPM = {
  npm_config_offline: 'true',
  npm_config_audit: 'false',
  npm_config_fund: 'false',
  npm_config_update_notifier: 'false',
  npm_config_yes: 'true',
  npm_config_cache: folder('npm-cache'),
};
const tsc = join(root, 'node_modules/typescript/bin/tsc');

/** Built apart, so that a test never changes this folder. "npm pack" builds by itself. */
async function packUp(): Promise<{ clone: string; pack: string }> {
  const copy = folder('build');
  for (const name of [
    'package.json',
    'README.md',
    'LICENSE',
    'tsconfig.json',
    'tsconfig.build.json',
  ])
    cpSync(join(root, name), join(copy, name));
  for (const name of ['src', 'scripts', 'docs'])
    cpSync(join(root, name), join(copy, name), { recursive: true });
  symlinkSync(join(root, 'node_modules'), join(copy, 'node_modules'));
  const { out, code } = await runProgram('npm', ['pack'], copy, NPM);
  assert.equal(code, 0, out);
  const pack = join(
    copy,
    readdirSync(copy).find((f) => f.endsWith('.tgz'))!,
  );
  return { clone: copy, pack };
}

async function install(pack: string): Promise<string> {
  const dir = folder('installed');
  writeFileSync(join(dir, 'package.json'), '{ "private": true, "type": "module" }');
  const { out, code } = await runProgram('npm', ['install', pack], dir, NPM);
  assert.equal(code, 0, out);
  return dir;
}

const { clone, pack } = await packUp();
const installed = await install(pack);

const CASES = [
  {
    input: 'I was charged twice',
    expect: { team: 'billing', urgent: true },
    wrong: [{ team: 'billing', urgent: false }],
  },
  { input: 'Do you have a plan for schools?', expect: { team: 'sales', urgent: false } },
];

test('it holds the program, its types, its pages and the notice for the prices, and nothing else', () => {
  const inside = join(installed, 'node_modules/cheapest-that-passes');
  assert.deepEqual(readdirSync(inside).sort(), [
    'LICENSE',
    'README.md',
    'dist',
    'docs',
    'package.json',
  ]);
  const names = readdirSync(join(root, 'src')).flatMap((f) => [
    f.replace('.ts', '.js'),
    f.replace('.ts', '.d.ts'),
  ]);
  assert.deepEqual(readdirSync(join(inside, 'dist')).sort(), names.sort());
  const prices = readFileSync(join(inside, 'dist/price-list.js'), 'utf8');
  for (const words of ['BerriAI/litellm', 'MIT License', 'Copyright (c) 2023 Berri AI'])
    assert.ok(prices.includes(words), words);
});

test('as the README says: installed from a clone beside it, npx finds it and job.ts loads', async () => {
  const dir = folder('beside');
  assert.equal((await runProgram('npm', ['init', '-y'], dir, NPM)).code, 0);
  const { out, code } = await runProgram('npm', ['install', clone], dir, NPM);
  assert.equal(code, 0, out);
  const npx = (...args: string[]) => runProgram('npx', ['cheapest-that-passes', ...args], dir, NPM);
  assert.equal((await npx('init')).code, 0);
  assert.match((await npx('job.json')).out, /at least one model/);
  const { out: set } = await runProgram('npm', ['pkg', 'set', 'type=module'], dir, NPM);
  assert.equal(set, '');
  const own = JSON.stringify({ instructions: 'x', cases: CASES, models: ['ollama:x'] });
  const text = `import { defineJob } from 'cheapest-that-passes';\nexport default defineJob(${own});`;
  writeFileSync(join(dir, 'job.ts'), text);
  assert.match((await npx('job.ts')).out, /Nothing was sent/);
});

test('in an empty folder: init and job.json through npx, a stop at the limit, and going on', async () => {
  const company = await standIn();
  try {
    const dir = folder('empty');
    const npx = (...args: string[]) =>
      runProgram('npx', [`--package=${pack}`, 'cheapest-that-passes', ...args], dir, NPM);
    const first = await npx('init');
    assert.equal(first.code, 0, first.out);
    const job = JSON.parse(readFileSync(join(dir, 'job.json'), 'utf8'));
    // About $1.90 for a question at its dearest, and $0.12 for one as it turns out.
    const price = { input: 1000, output: 1000 };
    const changed = {
      ...job,
      maxTokens: 500,
      providers: { local: { url: company.url, key: 'LOCAL_API_KEY' } },
      models: ['big', 'small'].map((id) => ({ model: `local:${id}`, price })),
    };
    writeFileSync(join(dir, 'job.json'), JSON.stringify(changed));
    writeFileSync(join(dir, '.env'), `LOCAL_API_KEY=${SECRET}\n`);

    const limit = (dollars: string) => npx('job.json', '--yes', '--max-dollars', dollars);
    const stopped = await limit('2.1');
    const asked = company.seen.length;
    assert.ok(asked > 0 && asked < 4, `${asked} asked\n${stopped.out}`);
    assert.match(stopped.out, /Stopped before the \$2\.1 limit.*kept/);
    assert.match(stopped.out, /Not finished, so not compared: local:small/);

    const finished = await limit('20');
    assert.equal(company.seen.length, 4, 'only what was missing is asked');
    assert.match(finished.out, new RegExp(`${asked} answers? already here`));
    assert.match(finished.out, /Cheapest that passes here: local:big/);
    assert.equal(finished.code, 0);
    const kept = readFileSync(join(dir, 'job.answers.jsonl'), 'utf8');
    assert.ok(!(stopped.out + finished.out + kept).includes(SECRET));
  } finally {
    company.close();
  }
});

/** Reads like the page about adding a model: a class, a one-line service and a function. */
const JOB = (url: string) => `
import { defineJob, Provider, type Question, type Reply } from 'cheapest-that-passes';

export class Acme extends Provider {
  override url = '${url}';
  override key = 'ACME_API_KEY';
  request(q: Question) {
    const messages = [{ content: q.instructions }, { content: q.input }];
    return { path: '/generate', body: { model: q.model, messages, limit: q.maxTokens } };
  }
  read(r: any): Reply {
    const [choice] = r.choices;
    return {
      text: choice.message.content,
      ending: choice.finish_reason === 'length' ? 'cut off' : 'done',
      inputTokens: r.usage.prompt_tokens,
      outputTokens: r.usage.completion_tokens,
    };
  }
}

export default defineJob({
  instructions: 'Sort the email',
  cases: ${JSON.stringify(CASES)},
  providers: {
    acme: new Acme(),
    line: { url: '${url}', key: 'LINE_API_KEY' },
    mine: async (q) => ({
      text: JSON.stringify({ team: /charged/.test(q.input) ? 'billing' : 'sales', urgent: false }),
      ending: 'done',
      dollars: 0,
    }),
  },
  models: [
    { model: 'acme:big', price: { input: 3, output: 15 } },
    { model: 'line:big', price: { input: 1, output: 5 } },
    'mine:rules',
  ],
});
`;

test('after an install, job.ts compares a class, a one-line service and a function', async () => {
  const company = await standIn();
  try {
    writeFileSync(join(installed, 'job.ts'), JOB(company.url));
    const bin = join(installed, 'node_modules/cheapest-that-passes/dist/cli.js');
    const env = { ACME_API_KEY: SECRET, LINE_API_KEY: SECRET };
    const { out, code } = await runFile(
      bin,
      ['job.ts', ...GO, '--trust', company.url],
      installed,
      env,
    );
    assert.equal(code, 0, out);
    assert.match(out, /\| acme:big +\| 2 of 2/);
    assert.match(out, /\| line:big +\| 2 of 2/);
    assert.match(out, /\| mine:rules +\| 1 of 2 .*\$0/);
    assert.match(out, /Cheapest that passes here: line:big/);
    assert.equal(company.seen.length, 4);
    assert.ok(company.seen.every((s) => s.headers.authorization === `Bearer ${SECRET}`));
  } finally {
    company.close();
  }
});

test('the class tester and run() work from the installed package', async () => {
  mkdirSync(join(installed, 'test'), { recursive: true });
  writeFileSync(join(installed, 'job.ts'), JOB('https://acme.example/v1'));
  writeFileSync(
    join(installed, 'test/acme.ts'),
    `import { run } from 'cheapest-that-passes';
import { testProvider } from 'cheapest-that-passes/test';
import job, { Acme } from '../job.ts';

const reply = (finish_reason: string) => ({
  choices: [{ message: { content: '{}' }, finish_reason }],
  usage: { prompt_tokens: 5, completion_tokens: 2 },
});
const reads = { text: '{}', inputTokens: 5, outputTokens: 2 };
testProvider(new Acme(), {
  good: { reply: reply('stop'), reads: { ...reads, ending: 'done' } },
  'cut off': { reply: reply('length'), reads: { ...reads, ending: 'cut off' } },
});
const { rows } = await run({ ...job, models: ['mine:rules'] }, { maxDollars: 1 });
console.log('right:', rows[0]!.right);
`,
  );
  const { out, code } = await runFile(join(installed, 'test/acme.ts'), [], installed);
  assert.deepEqual([out.trim(), code], ['right: 1', 0]);

  // Strict types hold for someone who has nothing else installed.
  const compilerOptions = {
    strict: true,
    noEmit: true,
    module: 'nodenext',
    target: 'es2022',
    types: [],
  };
  const config = JSON.stringify({ compilerOptions, files: ['job.ts'] });
  writeFileSync(join(installed, 'tsconfig.json'), config);
  const checked = await runProgram('node', [tsc, '-p', 'tsconfig.json'], installed);
  assert.equal(checked.code, 0, checked.out);
});
