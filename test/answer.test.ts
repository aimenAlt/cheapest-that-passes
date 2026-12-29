import assert from 'node:assert/strict';
import { test } from 'node:test';

import { readAnswer } from '../src/answer.ts';
import type { Ending } from '../src/types.ts';

const read = (text: string, want: 'json' | 'text' = 'json') =>
  readAnswer({ text, ending: 'done' }, want);
const fence = '```';

test('JSON is read as it is, also with a code fence inside one of its values', () => {
  const note = { note: `Run this:\n${fence}json\n{"b":2}\n${fence}\nthen stop` };
  assert.deepEqual(read(JSON.stringify(note)), { json: note });
  const wrapped = `${fence}json\n${JSON.stringify(note)}\n${fence}`;
  assert.deepEqual(read(wrapped), { json: note });
  assert.deepEqual(read(' "billing" '), { json: 'billing' });
});

test('words around the JSON, with or without a fence, do not matter', () => {
  assert.deepEqual(read('Here it is: {"a":"}"} Hope [that] helps!'), { json: { a: '}' } });
  assert.deepEqual(read(`Sure!\n${fence}json\n[1,2]\n${fence}\nDone.`), { json: [1, 2] });
  assert.deepEqual(read(`Sure!\n${fence}\n"billing"\n${fence}`), { json: 'billing' });
});

test('a guess is never made', () => {
  assert.deepEqual(read('{"a":1} or maybe {"a":2}'), { none: 'notJson' }, 'two answers');
  assert.deepEqual(read('{"a": {"b":1}, oops}'), { none: 'notJson' }, 'not a part of a broken one');
  assert.deepEqual(read('{"a": {"b":1}'), { none: 'notJson' }, 'half an answer');
  assert.deepEqual(read('I am not sure'), { none: 'notJson' });
  assert.deepEqual(read(''), { none: 'notJson' });
});

test('plain text stays as it is', () => {
  assert.deepEqual(read('{"a":1}', 'text'), { json: '{"a":1}' });
});

test('only a finished reply can hold an answer', () => {
  const none = (ending: Ending) => readAnswer({ text: '{"a":1}', ending }, 'json');
  assert.deepEqual(none('cut off'), { none: 'cutOff' });
  assert.deepEqual(none('refused'), { none: 'refused' });
  assert.deepEqual(none('failed'), { none: 'failed' });
});

test('the same JSON twice, or a mark such as [1], is still one answer', () => {
  const twice = `Draft {"a":1,"b":2} Final: ${fence}json\n{ "b": 2, "a": 1 }\n${fence}`;
  assert.deepEqual(read(twice), { json: { a: 1, b: 2 } });
  assert.deepEqual(read('As asked [1]: {"a":1}'), { json: { a: 1 } });
  assert.deepEqual(read('Sure :{ here: {"a":1}'), { json: { a: 1 } });
  assert.deepEqual(read('{team: {"a":1}}'), { none: 'notJson' }, 'a part of a broken one');
});
