import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { init, STARTERS } from '../src/init.ts';
import { load } from '../src/job.ts';
import { priceOf } from '../src/prices.ts';

const empty = () => mkdtempSync(join(tmpdir(), 'init-'));
const read = (dir: string, name: string) => readFileSync(join(dir, name), 'utf8');

test('init writes a job that works, only for companies whose key is there', async () => {
  const dir = empty();
  writeFileSync(join(dir, '.env'), 'ANTHROPIC_API_KEY=made-up-secret');
  const said = init(dir, { GEMINI_API_KEY: 'made-up-other' });
  const job = await load(join(dir, 'job.json'));
  assert.deepEqual([...new Set(job.models.map((m) => m.company))], ['anthropic', 'google']);
  assert.equal(job.cases.length, 2);
  assert.match(said, /Found ANTHROPIC_API_KEY, GEMINI_API_KEY/);
  assert.doesNotMatch(said + read(dir, 'job.json'), /made-up/);
});

test('every starter model has a price', () => {
  for (const [company, ids] of Object.entries(STARTERS))
    for (const id of ids) assert.ok(priceOf(company, id), `${company}:${id}`);
});

test('without a key it says where to get one, and a second init fills in the models', async () => {
  const dir = empty();
  assert.match(init(dir, {}), /OPENAI_API_KEY\n +https:\/\//);
  const mine = read(dir, 'job.json').replace(
    'Do you have a plan for schools?',
    () => 'My own words $&',
  );
  writeFileSync(join(dir, 'job.json'), mine);
  assert.match(init(dir, { GROQ_API_KEY: 'x' }), /Filled in the models/);
  assert.match(read(dir, 'job.json'), /My own words \$&/);
  assert.equal((await load(join(dir, 'job.json'))).models[0]!.company, 'groq');
});

test('a job that is already there is left alone', () => {
  const dir = empty();
  writeFileSync(join(dir, 'job.json'), '{ "models": ["mine:one"] }');
  assert.match(init(dir, { GROQ_API_KEY: 'x' }), /left as it is/);
  assert.equal(read(dir, 'job.json'), '{ "models": ["mine:one"] }');
});

test('.gitignore keeps what it has and gets each line once', () => {
  const dir = empty();
  writeFileSync(join(dir, '.gitignore'), '# mine\r\n.env\r\nnode_modules');
  init(dir, {});
  init(dir, {});
  const after = '# mine\r\n.env\r\nnode_modules\r\n*.answers.jsonl\r\n';
  assert.equal(read(dir, '.gitignore'), after);

  const fresh = empty();
  assert.equal(existsSync(join(fresh, '.gitignore')), false);
  init(fresh, {});
  assert.equal(read(fresh, '.gitignore'), '*.answers.jsonl\n.env\n');
});

test('only an empty list of models at the top of the job is filled in', async () => {
  const dir = empty();
  const case1 = (models: string[]) =>
    `{ "input": "x", "expect": { "models": ${JSON.stringify(models)} } }`;
  const job = (models: string) =>
    `{ "instructions": "x", "cases": [${case1([])}], "models":  ${models} }`;
  writeFileSync(join(dir, 'job.json'), job('["mine:one"]'));
  assert.match(init(dir, { GROQ_API_KEY: 'x' }), /left as it is/);
  assert.equal(read(dir, 'job.json'), job('["mine:one"]'));

  writeFileSync(join(dir, 'job.json'), job('[ ]'));
  assert.match(init(dir, { GROQ_API_KEY: 'x' }), /Filled in the models/);
  const filled = JSON.parse(read(dir, 'job.json'));
  assert.equal(filled.models.length, 2);
  assert.deepEqual(filled.cases[0].expect, { models: [] });
});

test('files in another encoding are left alone, and it says what to add by hand', () => {
  const dir = empty();
  const latin = Buffer.from('{ "instructions": "caf\u00e9", "models": [] }', 'latin1');
  const wide = Buffer.from('\uFEFFnode_modules\n', 'utf16le');
  writeFileSync(join(dir, 'job.json'), latin);
  writeFileSync(join(dir, '.gitignore'), wide);
  const said = init(dir, { GROQ_API_KEY: 'x' });
  assert.deepEqual(readFileSync(join(dir, 'job.json')), latin);
  assert.deepEqual(readFileSync(join(dir, '.gitignore')), wide);
  assert.match(said, /job\.json is already here/);
  assert.match(said, /\.gitignore.*yourself.*\*\.answers\.jsonl.*\.env/);
});
