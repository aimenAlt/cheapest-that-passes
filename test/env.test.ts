import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { readEnv } from '../src/env.ts';

const folder = (text?: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'env-'));
  if (text !== undefined) writeFileSync(join(dir, '.env'), text);
  return dir;
};

test('every usual way to write a line in .env works', () => {
  const dir = folder(
    [
      '\uFEFFPLAIN_KEY=one',
      'export SHELL_KEY=two',
      'SPACED_KEY = three  # mine',
      'DOUBLE_KEY="four # not a comment" # a comment',
      "SINGLE_KEY='five'",
      'HASH_KEY=si#x',
      'TWICE_KEY=old',
      'TWICE_KEY=new',
      'EMPTY_KEY=',
      '# OFF_KEY=seven',
    ].join('\r\n'),
  );
  const names = 'PLAIN SHELL SPACED DOUBLE SINGLE HASH TWICE EMPTY OFF'
    .split(' ')
    .map((n) => `${n}_KEY`);
  assert.deepEqual(readEnv(dir, names, {}), {
    PLAIN_KEY: 'one',
    SHELL_KEY: 'two',
    SPACED_KEY: 'three',
    DOUBLE_KEY: 'four # not a comment',
    SINGLE_KEY: 'five',
    HASH_KEY: 'si#x',
    TWICE_KEY: 'new',
    EMPTY_KEY: undefined,
    OFF_KEY: undefined,
  });
});

test('only the names asked for come back, and the environment wins', () => {
  const dir = folder('A_KEY=file\nB_KEY=file\nSECRET_KEY=file');
  const found = readEnv(dir, ['A_KEY', 'B_KEY'], { A_KEY: 'env', OTHER_KEY: 'env' });
  assert.deepEqual(found, { A_KEY: 'env', B_KEY: 'file' });
});

test('no .env is fine, and one that cannot be read says so', () => {
  assert.deepEqual(readEnv(folder(), ['A_KEY'], {}), { A_KEY: undefined });
  const dir = folder();
  mkdirSync(join(dir, '.env'));
  assert.throws(() => readEnv(dir, ['A_KEY'], {}), /\.env is there but can't be read/);
});
