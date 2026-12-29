import assert from 'node:assert/strict';
import { test } from 'node:test';

import { didYouMean } from '../src/spelling.ts';
import { visible } from '../src/table.ts';

test('two swapped letters are one mistake', () => {
  assert.match(didYouMean('$nwe', ['$none', '$new']), /"\$new"/);
  assert.match(didYouMean('inti', ['models', 'init']), /"init"/);
  assert.equal(didYouMean('receipt', ['init', 'models']), '');
});

test('signs that a screen would obey are shown, not sent', () => {
  assert.equal(visible('a\u001b[2K\rb\u202ec\u009b'), 'a\\u001b[2K\\u000db\\u202ec\\u009b');
  assert.equal(visible('one\ntwo'), 'one\ntwo');
});
