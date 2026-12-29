import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';

import { SetupError } from '../src/errors.ts';
import { fileStore } from '../src/store.ts';

const newPath = () => join(mkdtempSync(join(tmpdir(), 'store-')), 'a.jsonl');
const kept = (key: string) => ({ key, model: 'acme:big', got: '{}', ms: 1 });

test('a line that was only half written costs one answer, not the file', () => {
  for (const half of ['{"key":"c","model":"ac', '{"k']) {
    const path = newPath();
    fileStore(path).put(kept('a'));
    appendFileSync(path, half);
    const store = fileStore(path);
    assert.ok(store.get('a'));
    assert.equal(store.get('c'), undefined);
    store.put(kept('b'));
    assert.ok(fileStore(path).get('a'));
    assert.ok(fileStore(path).get('b'), 'the next answer gets a line of its own');
  }
});

test('a file that holds something else is refused, and stays as it was', () => {
  for (const text of ['# My notes\n', '{"a":1}\n', '[]']) {
    const path = newPath();
    writeFileSync(path, text);
    assert.throws(() => fileStore(path), SetupError);
    assert.equal(readFileSync(path, 'utf8'), text);
  }
});

test('a folder that is not there is named before anything is paid for', () => {
  assert.throws(() => fileStore(join(newPath(), 'x.jsonl')), SetupError);
});

test('a file that can not be written is named before anything is paid for', () => {
  assert.throws(() => fileStore(mkdtempSync(join(tmpdir(), 'store-'))), /can't be used/);
  // The one who runs everything, as in many containers, may write anywhere.
  if (process.getuid?.() === 0) return;
  const path = newPath();
  writeFileSync(path, '', { mode: 0o444 });
  assert.throws(() => fileStore(path), /can't be used/);
});
