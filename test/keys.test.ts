/** Where a key may go, and what a job from someone else can reach. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { load } from '../src/job.ts';
import { send } from '../src/send.ts';
import type { Question } from '../src/types.ts';
import { mayTravel } from '../src/yes.ts';
import { jobWith, runFile, standIn, stub } from './helpers.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const SECRET = 'made-up-secret-7';
const cli = (cwd: string, args: string[], env?: Record<string, string>) =>
  runFile(join(root, 'src/cli.ts'), args, cwd, env);
const empty = () => mkdtempSync(join(tmpdir(), 'keys-'));
const GO = ['job.json', '--yes', '--max-dollars', '1'];

test('a key from your environment goes to an unknown address only when you name that address', async () => {
  const company = await standIn();
  try {
    const dir = empty();
    const job = {
      instructions: 'x',
      cases: [{ input: 'I was charged', expect: { team: 'billing' } }],
      providers: { acme: { url: company.url, key: 'ACME_API_KEY' } },
      models: [{ model: 'acme:big', price: { input: 1, output: 1 } }],
    };
    writeFileSync(join(dir, 'job.json'), JSON.stringify(job));
    const env = { ACME_API_KEY: SECRET };
    const { origin } = new URL(company.url);

    const no = await cli(dir, GO, env);
    assert.match(no.out, /ACME_API_KEY.*your environment.*--yes doesn't cover/);
    assert.ok(no.out.includes(`--trust ${origin}`), no.out);
    assert.deepEqual([no.code, company.seen.length], [1, 0]);
    const other = await cli(dir, [...GO, '--trust', 'https://other.example'], env);
    assert.deepEqual([other.code, company.seen.length], [1, 0]);

    const yes = await cli(dir, [...GO, '--trust', company.url], env);
    assert.deepEqual([yes.code, company.seen.length], [0, 1]);

    // You put this one beside the job yourself.
    const beside = empty();
    writeFileSync(join(beside, 'job.json'), JSON.stringify(job));
    writeFileSync(join(beside, '.env'), `ACME_API_KEY=${SECRET}\n`);
    assert.equal((await cli(beside, GO)).code, 0);
    assert.equal(company.seen.length, 2);
  } finally {
    company.close();
  }
});

test('without --yes each address has a question of its own', async () => {
  const trips = [
    { key: 'A_API_KEY', address: 'https://a.example' },
    { key: 'B_API_KEY', address: 'https://b.example' },
  ];
  const asks = async (typed: string[], trusted: string[] = []) => {
    const input = new PassThrough();
    const output = new PassThrough();
    let shown = '';
    output.on('data', (d) => {
      shown += d;
      if (/y\/N $/.test(shown)) input.write(`${typed.shift() ?? ''}\n`);
    });
    return { may: await mayTravel(trips, trusted, input, output), shown };
  };
  const both = await asks(['y', 'y']);
  assert.equal(both.may, true);
  assert.match(
    both.shown,
    /A_API_KEY to https:\/\/a\.example\?[^]*B_API_KEY to https:\/\/b\.example\?/,
  );
  assert.equal((await asks(['y', ''])).may, false);
  const one = await asks(['y'], ['https://a.example/v1']);
  assert.equal(one.may, true);
  assert.doesNotMatch(one.shown, /A_API_KEY/);
});

test('a cases file has to be in the folder of the job', async () => {
  const dir = empty();
  mkdirSync(join(dir, 'job/more'), { recursive: true });
  const cases = JSON.stringify([{ input: 'a', expect: { b: 1 } }]);
  for (const file of ['secret.json', 'job/cases.json', 'job/more/cases.json', 'job/..odd.json'])
    writeFileSync(join(dir, file), cases);
  symlinkSync(join(dir, 'secret.json'), join(dir, 'job/link.json'));
  const from = (file: string) => {
    const job = { instructions: 'x', models: ['openai:gpt-6-luna'], cases: file };
    writeFileSync(join(dir, 'job/job.json'), JSON.stringify(job));
    return load(join(dir, 'job/job.json'));
  };
  for (const file of ['cases.json', './more/cases.json', '..odd.json']) await from(file);
  for (const file of ['../secret.json', join(dir, 'secret.json'), 'link.json'])
    await assert.rejects(from(file), /inside the folder of the job/, file);
});

test('a short key is hidden in errors too', async () => {
  const q: Question = { model: 'x', instructions: 'i', input: 'a', want: 'json', maxTokens: 9 };
  const providers = { a: { url: 'https://a.example', key: 'A_API_KEY' } };
  const [model] = jobWith({ providers, models: ['a:x'] }).models;
  const env = { A_API_KEY: 'k3y-9' };
  for (const status of [401, 500]) {
    const { fetch } = stub({ error: { message: 'your key k3y-9 is wrong' } }, status);
    await assert.rejects(send(model!, q, { env, fetch }), (e: Error) => {
      assert.ok(!e.message.includes('k3y-9') && e.message.includes('***'), e.message);
      return true;
    });
  }
});

test('it says that a job.ts has already run', async () => {
  const dir = empty();
  const job = `export default { instructions: 'x', models: ['ollama:x'], cases: [{ input: 'a', expect: { b: 1 } }] };`;
  writeFileSync(join(dir, 'job.ts'), job);
  assert.match((await cli(dir, ['job.ts'])).out, /job\.ts is a program, and it has already run/);
  assert.match((await cli(dir, ['--help'])).out, /job\.ts.*runs as soon as it is loaded/);
});
