import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { readJson } from '../src/read-json.ts';

const file = join(mkdtempSync(join(tmpdir(), 'json-')), 'job.json');
const read = (text: string) => {
  writeFileSync(file, text);
  return readJson(file, 'job.json');
};

test('a mistake is named with its line, and nothing of the text is shown', () => {
  const wrong: [string, RegExp][] = [
    ['{\n "a": ["x",],\n "b": 1 }', /^job\.json can't be read: line 2, .*comma too many/],
    ['{ "a": 1,\n}', /line 2, .*comma too many/],
    ['{ "a": 1\n "b": 2 }', /line 2, .*comma is missing/],
    ['{ "a" 1 }', /line 1, .*":" is missing/],
    ['{ "a": ', /ends too early/],
    ['{ "a": "x', /line 1/],
    ["{ 'a': 1 }", /line 1/],
    ['{ "a": 1 } x', /line 1/],
    ['{ "a": 01 }', /line 1/],
    ['sk-made-up-secret', /line 1/],
    ['', /ends too early/],
  ];
  for (const [text, says] of wrong)
    assert.throws(
      () => read(text),
      (e: Error) => says.test(e.message) && !e.message.includes('made-up'),
      text,
    );
});

test('good JSON is read, also with a mark at its start', () => {
  const good = { a: [1, -2.5e3, true, null, 'x\n"\u00e9'], b: { c: [] }, d: {} };
  assert.deepEqual(read(`\uFEFF${JSON.stringify(good, null, 2)}`), good);
});

test('a file that is not there is said so', () => {
  assert.throws(
    () => readJson('/nowhere/x.json', 'x.json'),
    /^SetupError: There is no file x\.json/,
  );
});
