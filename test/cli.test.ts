import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type { Job } from '../src/types.ts';
import { runFile, standIn } from './helpers.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const SECRET = 'made-up-secret-7';

const cli = (cwd: string, args: string[], env?: Record<string, string>) =>
  runFile(join(root, 'src/cli.ts'), args, cwd, env);
const empty = () => mkdtempSync(join(tmpdir(), 'cli-'));

test('from an empty folder: init, a preview that sends nothing, a run, a table, code that works', async () => {
  const company = await standIn();
  try {
    const dir = empty();
    const file = join(dir, 'job.json');
    assert.equal((await cli(dir, ['init'], { GROQ_API_KEY: SECRET })).code, 0);
    assert.deepEqual(readdirSync(dir).sort(), ['.gitignore', 'job.json']);

    // The same job, asked of the company on this computer.
    const job: Job = JSON.parse(readFileSync(file, 'utf8'));
    job.providers = { local: { url: company.url, key: 'LOCAL_API_KEY' } };
    job.models = [
      { model: 'local:big', price: { input: 3, output: 15 } },
      { model: 'local:small', price: { input: 0.1, output: 0.4 } },
    ];
    writeFileSync(file, JSON.stringify(job));
    writeFileSync(join(dir, '.env'), `LOCAL_API_KEY=${SECRET}\n`);

    const looked = await cli(dir, ['job.json']);
    assert.match(looked.out, /with the key in LOCAL_API_KEY: local:big, local:small/);
    assert.match(looked.out, /Nothing was sent/);
    assert.equal(looked.code, 1);
    assert.equal(company.seen.length, 0);

    const ran = await cli(dir, ['job.json', '--yes', '--max-dollars', '1']);
    assert.equal(ran.code, 0);
    assert.equal(company.seen.length, 4);
    assert.ok(company.seen.every((s) => s.headers.authorization === `Bearer ${SECRET}`));
    assert.match(ran.out, /\| local:big +\| 2 of 2 .*yes, but it could be luck/);
    assert.match(ran.out, /\| local:small +\| 1 of 2 .*\| no /);
    assert.match(
      ran.out,
      /What local:small got wrong\n- 1: .*\n  urgent should be true, but is false/,
    );
    assert.match(ran.out, /Cheapest that passes here: local:big.*too few to choose by/);

    const again = await cli(dir, ['job.json', '--yes', '--max-dollars', '1']);
    assert.equal(company.seen.length, 4, 'nothing is asked twice');
    assert.match(again.out, /Cheapest that passes here: local:big/);

    const kept = readFileSync(join(dir, 'job.answers.jsonl'), 'utf8');
    assert.ok(![looked.out, ran.out, again.out, kept].some((text) => text.includes(SECRET)));

    // The code at the end, as someone would paste it.
    const code = /import \{ ask \}[^]*?\n\}\);/.exec(ran.out)![0];
    const index = pathToFileURL(join(root, 'src/index.ts')).href;
    writeFileSync(
      join(dir, 'use.ts'),
      `${code.replace("'cheapest-that-passes'", `'${index}'`).replace('your text', 'I was charged')}
console.log(JSON.stringify(json));`,
    );
    const used = await runFile(join(dir, 'use.ts'), [], dir, { LOCAL_API_KEY: SECRET });
    assert.match(used.out, /\{"team":"billing","urgent":true,"summary":"Some words"\}/);
    const sent = company.seen.map((s) => JSON.parse(s.body));
    assert.deepEqual({ ...sent[4], messages: 0 }, { ...sent[0], messages: 0 });
    assert.deepEqual(sent[4].messages[0], sent[0].messages[0]);
  } finally {
    company.close();
  }
});

test('every mistake gets plain words with the fix, and sends nothing', async () => {
  const dir = empty();
  const write = (name: string, models: unknown[]) =>
    writeFileSync(
      join(dir, name),
      JSON.stringify({ instructions: 'x', models, cases: [{ input: 'a', expect: { b: 1 } }] }),
    );
  write('job.json', ['groq:openai/gpt-oss-20b']);
  write('new.json', ['groq:brand-new']);
  writeFileSync(join(dir, 'broken.json'), '{ "models": ');
  writeFileSync(join(dir, 'job.ts'), "import { defineJob } from 'cheapest-that-passes';\n");
  const go = ['--yes', '--max-dollars', '1'];
  const wrong: [string[], RegExp][] = [
    [['nothing.json'], /There is no file nothing\.json/],
    [['broken.json'], /broken\.json can't be read/],
    [['job.json', '--yes'], /--yes needs a limit too.*--max-dollars 1/],
    [['job.json', '--max-dollars', 'one'], /a number above 0.*not "one"/],
    [['job.json', '--max-dollars', '0'], /a number above 0/],
    [['job.json', '--fast'], /--fast[^]*--help shows/],
    [['job.json', 'new.json'], /One job at a time/],
    [['job.json', ...go], /GROQ_API_KEY is not set.*https:\/\/console\.groq\.com/],
    [['models', 'nope'], /No model in the price list has "nope"/],
  ];
  for (const [args, words] of wrong) {
    const { out, code } = await cli(dir, args);
    assert.match(out, words);
    assert.doesNotMatch(out, /^\s+at /m, 'no stack');
    assert.equal(code, 1, args.join(' '));
  }
  const unpriced = await cli(dir, ['new.json', ...go], { GROQ_API_KEY: SECRET });
  assert.match(unpriced.out, /Nothing was sent.*groq:brand-new.*"price"/);
  assert.equal(unpriced.code, 1);
  for (const name of ['ollama:', 'Ollama'])
    assert.match((await cli(dir, ['models', name])).out, /on your own computer\nFree, no key/);
  assert.match(
    (await cli(dir, ['job.ts'])).out,
    /npm install --save-dev \.\.\/cheapest-that-passes/,
  );
});

test('--timeout decides how long to wait for an answer', async () => {
  let asked = 0;
  // Never answers the first time.
  const slow = createServer((_, response) => {
    if (++asked === 1) return;
    response.end(
      JSON.stringify({ choices: [{ message: { content: '{"b":1}' }, finish_reason: 'stop' }] }),
    );
  });
  await new Promise<void>((done) => slow.listen(0, '127.0.0.1', done));
  try {
    const dir = empty();
    const url = `http://127.0.0.1:${(slow.address() as AddressInfo).port}/v1`;
    const job = {
      instructions: 'x',
      providers: { local: { url } },
      models: [{ model: 'local:slow', price: { input: 0, output: 0 } }],
      cases: [{ input: 'a', expect: { b: 1 } }],
    };
    writeFileSync(join(dir, 'job.json'), JSON.stringify(job));
    const go = ['job.json', '--yes', '--max-dollars', '1', '--timeout'];
    const { out } = await cli(dir, [...go, '1']);
    assert.match(out, /local:slow +\| 1 of 1/);
    assert.equal(asked, 2);
    const wrong = await cli(dir, [...go, 'long']);
    assert.match(wrong.out, /--timeout needs a number of seconds.*not "long"/);
  } finally {
    slow.closeAllConnections();
    slow.close();
  }
});

test('a kept reply that the class can not read is mentioned on every run', async () => {
  const company = await standIn();
  try {
    const dir = empty();
    const index = pathToFileURL(join(root, 'src/index.ts')).href;
    writeFileSync(
      join(dir, 'job.ts'),
      `import { Provider } from '${index}';
class Acme extends Provider {
  url = '${company.url}';
  request(q) { return { path: '/x', body: { model: q.model, messages: [{}, { content: q.input }] } }; }
  read(r) { return r.nothing.here; }
}
export default {
  instructions: 'Sort it',
  cases: [{ input: 'I was charged', expect: { team: 'billing' } }],
  providers: { acme: new Acme() },
  models: [{ model: 'acme:big', price: { input: 0, output: 0 } }],
};`,
    );
    for (const _ of [1, 2]) {
      const { out, code } = await cli(dir, ['job.ts', '--yes', '--max-dollars', '1']);
      assert.match(out, /acme:big, case 1: .*could not be read.*run again, for free/);
      assert.doesNotMatch(out, /^\s+at /m, 'no stack');
      assert.equal(code, 1);
    }
    assert.equal(company.seen.length, 1);
  } finally {
    company.close();
  }
});

test('every example runs without a key, and has a model that passes', async () => {
  const best = { 'product-reviews': 'pretend:large', 'choose-an-action': 'pretend:medium' };
  for (const [name, model] of Object.entries(best)) {
    const answers = join(empty(), 'a.jsonl');
    const args = [`examples/${name}/job.ts`, '--yes', '--max-dollars', '1', '--answers', answers];
    const { out, code } = await cli(root, args);
    assert.equal(code, 0, out);
    assert.ok(out.includes(`Cheapest that passes here: ${model},`), out);
  }
});

test('the demo runs without a key and prints what the README shows', async () => {
  const answers = join(empty(), 'a.jsonl');
  const job = 'examples/support-emails/job.ts';
  const args = [job, '--yes', '--max-dollars', '1', '--answers', answers];
  const { out } = await cli(root, args);
  const shown = /```text demo\n([\s\S]*?)```/.exec(readFileSync(`${root}README.md`, 'utf8'))![1]!;
  for (const part of shown.split('...\n')) assert.ok(out.includes(part.trim()), part);
});

test('a mistake in job.ts is one plain message, without the insides of Node', async () => {
  const index = pathToFileURL(join(root, 'src/index.ts')).href;
  const wrong: [text: string, says: RegExp][] = [
    ["import './nope.ts';", /job\.ts can't be loaded.*nope\.ts/],
    ["import 'not-installed-here';", /job\.ts can't be loaded.*not-installed-here/],
    [
      'export default { fixes: [{, };',
      // Not every version of Deno tells a program the line.
      'Deno' in globalThis
        ? /^(?=[^]*Unexpected token)job\.ts can't be loaded/
        : /^(?=[^]*Unexpected token)job\.ts can't be loaded[^]*job\.ts:1/,
    ],
  ];
  for (const [text, says] of wrong) {
    const dir = empty();
    writeFileSync(join(dir, 'job.ts'), text);
    const { out, code } = await cli(dir, ['job.ts']);
    assert.match(out, says);
    assert.doesNotMatch(out, /^\s+at |node:internal/m);
    assert.equal(code, 1);
  }
  if ('Deno' in globalThis) return; // Deno reads a .ts file as a module, whatever package.json says.
  const dir = empty();
  writeFileSync(join(dir, 'package.json'), '{ "type": "commonjs" }');
  writeFileSync(
    join(dir, 'job.ts'),
    `import { defineJob } from '${index}';\nexport default defineJob({});`,
  );
  assert.match((await cli(dir, ['job.ts'])).out, /npm pkg set type=module/);
});

test('a typo in the command gets a suggestion too', async () => {
  const dir = empty();
  assert.match((await cli(dir, ['inti'])).out, /Did you mean "init"/);
  const { out } = await cli(dir, ['job.json', '--max-dolars', '3']);
  assert.match(out, /--max-dolars.*Did you mean "--max-dollars"/);
  assert.doesNotMatch(out, /positional/);
});

test('what a company or a function says can not leak a key or move the cursor', async () => {
  const dir = empty();
  writeFileSync(
    join(dir, 'job.ts'),
    `export default {
  instructions: 'x',
  cases: [{ input: 'a', expect: { b: 1 } }],
  providers: { mine: async () => { throw new Error('bad \\u001b[2K key ' + process.env.OPENAI_API_KEY); } },
  models: ['mine:x'],
};`,
  );
  const args = ['job.ts', '--yes', '--max-dollars', '1'];
  const { out } = await cli(dir, args, { OPENAI_API_KEY: SECRET });
  assert.match(out, /Your function failed: bad .* key \*\*\*/);
  assert.ok(!out.includes(SECRET) && !out.includes('\u001b'));
});
