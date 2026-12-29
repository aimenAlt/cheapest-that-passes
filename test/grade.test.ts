import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fits, grade, NO_RULES } from '../src/grade.ts';
import type { Check, Json, Rules } from '../src/types.ts';

test('only what is written is graded', () => {
  assert.ok(fits({ kind: 'todo' }, { kind: 'todo', title: 'anything' }));
  assert.ok(!fits({ kind: 'todo' }, { kind: 'event' }));
  assert.ok(!fits({ kind: 'todo' }, null));
  assert.ok(!fits({ kind: 'todo' }, 'todo'));
});

test('a list has the same number of items, in any order', () => {
  const expected = [{ kind: 'todo' }, { kind: 'event' }];
  assert.ok(fits(expected, [{ kind: 'event' }, { kind: 'todo' }]));
  assert.ok(!fits(expected, [{ kind: 'todo' }]));
  assert.ok(!fits(expected, [{ kind: 'todo' }, { kind: 'event' }, { kind: 'note' }]));
  assert.ok(!fits(expected, [{ kind: 'todo' }, { kind: 'todo' }]));
  assert.ok(fits([], []));
  assert.ok(!fits([], undefined));
});

test('items are paired so that most checks are right, not first come first served', () => {
  // The first item fits both answers. Only one way round fits everything.
  const expected: Json = [{ kind: 'todo' }, { kind: 'todo', topic: 'work' }];
  const answer: Json = [{ kind: 'todo', topic: 'work' }, { kind: 'todo' }];
  assert.ok(fits(expected, answer));
});

test('pairing finds the best of every possible order', () => {
  // Every order of five, tried one by one, never beats the pairing.
  const orders = (xs: number[]): number[][] =>
    xs.length ? xs.flatMap((x, i) => orders(xs.toSpliced(i, 1)).map((o) => [x, ...o])) : [[]];
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 25; round++) {
    const make = () =>
      Array.from({ length: 5 }, () => ({ a: random(3), b: random(3), c: random(2) }));
    const [expected, actual] = [make(), make()];
    // The fields of an item. That the item is there at all is one more check, in its own field "[]".
    const right = (e: Json, a: Json) => grade(e, a).filter((c) => c.ok && c.field !== '[]').length;
    const best = Math.max(
      ...orders([0, 1, 2, 3, 4]).map((o) =>
        o.reduce((sum, j, i) => sum + right(expected[i]!, actual[j]!), 0),
      ),
    );
    assert.equal(right(expected, actual), best);
  }
});

const OPERATORS: [expected: Json, yes: (Json | undefined)[], no: (Json | undefined)[]][] = [
  [{ $any: true }, ['Career', 0, false, ['a']], [null, undefined, '', []]],
  [{ $none: true }, [null, undefined, '', []], ['Career', 0, false]],
  [{ $oneOf: ['work', { $has: 'office' }] }, ['work', 'The Office'], ['home', null]],
  [{ $not: 'home' }, ['work', null], ['home']],
  [{ $has: 'milk' }, ['Buy MILK today'], ['bread', null, 5]],
  [{ $near: [10, 0.5] }, [10, 9.5, 10.5], [9, '10', null]],
  [{ $includes: ['a'] }, [['a'], ['b', 'a']], [['b'], [], null]],
  [{ $ordered: ['a', 'b'] }, [['a', 'b']], [['b', 'a'], ['a'], ['a', 'b', 'c']]],
];
for (const [expected, yes, no] of OPERATORS)
  test(`${Object.keys(expected as object)[0]} fits what it should and nothing else`, () => {
    for (const a of yes) assert.ok(fits(expected, a), JSON.stringify(a));
    for (const a of no) assert.ok(!fits(expected, a), JSON.stringify(a));
  });

test('a misspelt operator is an error, never a silent miss', () => {
  assert.throws(() => grade({ $anything: true }, 1), /Unknown operator \$anything/);
  assert.throws(() => grade({ $any: true, kind: 'todo' }, 1), /\$any can't share .* "kind"/);
});

test('every check says where it is, and its field without the index', () => {
  const [there, kind] = grade({ items: [{ kind: 'todo' }] }, { items: [{ kind: 'note' }] });
  assert.deepEqual([there!.field, there!.at, there!.ok], ['items[]', 'items[0]', true]);
  assert.deepEqual(kind, {
    field: 'items[].kind',
    at: 'items[0].kind',
    ok: false,
    expected: 'todo',
    actual: 'note',
  });
});

const WHOLE = {
  summary: 'Two things',
  items: [
    { kind: 'todo', title: 'Update CV', new_topic: 'Career', topics: ['Work'] },
    { kind: 'event', title: 'Dentist', new_topic: null, topics: [] },
  ],
};

const rules = (map: Rules['grade']): Rules => ({ ...NO_RULES, grade: map });

test('rules by field: ignore some, and ask only that others are filled in', () => {
  const some = rules({
    'items[].title': 'ignore',
    summary: 'ignore',
    'items[].new_topic': 'filled',
  });
  const answer = (topic: string | null) => ({
    summary: 'x',
    items: [
      { kind: 'event', title: 'y', new_topic: null, topics: [] },
      { kind: 'todo', title: 'z', new_topic: topic, topics: ['Work'] },
    ],
  });
  assert.ok(fits(WHOLE, answer('Job hunt'), some), 'any name for the new topic will do');
  assert.ok(!fits(WHOLE, answer(null), some), 'but there has to be one');
});

test('rules by field: ignore everything but the fields named', () => {
  const only = (field: string) => rules({ '*': 'ignore', [field]: 'exact' });
  const graded = (field: string) => grade(WHOLE, undefined, only(field)).map((c) => c.at);
  const kinds = graded('items[].kind');
  assert.ok(kinds.includes('items[0].kind') && kinds.includes('items[1].kind'));
  assert.ok(kinds.every((at) => at.endsWith('.kind')));
  assert.ok(graded('items[].topics').every((at) => at.includes('.topics')));
});

test('a rule by field reaches inside a rule written in a case, and never reverses it', () => {
  const some = rules({ 'i[].title': 'ignore', t: 'filled' });
  assert.ok(fits({ i: { $includes: [{ k: 1, title: 'x' }] } }, { i: [{ k: 1 }] }, some));
  assert.ok(!fits({ t: { $none: true } }, { t: 'x' }, some));
});

const wrong = (expected: Json, actual: Json | undefined, some: Rules = NO_RULES): Check[] =>
  grade(expected, actual, some).filter((c) => !c.ok);
const places = (expected: Json, actual: Json | undefined, some?: Rules) =>
  wrong(expected, actual, some).map((c) => c.at);

test('a missing item is one mistake, however many fields it has', () => {
  const lines = [
    { sku: 'lamp', qty: 2, price: 20 },
    { sku: 'bulb', qty: 1, price: 5 },
  ];
  const [only, ...rest] = wrong({ lines }, { lines: [lines[1]!] });
  assert.equal(rest.length, 0);
  assert.deepEqual(only, {
    field: 'lines[]',
    at: 'lines[0]',
    ok: false,
    expected: lines[0],
    actual: undefined,
  });
  assert.equal(wrong({ lines }, {}).length, 2);
});

test('every extra item is one mistake, and is shown', () => {
  const extras = wrong({ tags: ['a'] }, { tags: ['x', 'a', { y: 1, z: 2 }] });
  assert.deepEqual(
    extras.map((c) => [c.field, c.at, c.expected, c.actual]),
    [
      ['tags[]', 'tags[0]', undefined, 'x'],
      ['tags[]', 'tags[2]', undefined, { y: 1, z: 2 }],
    ],
  );
});

test('one value for another is one mistake, and one object for another is two', () => {
  assert.equal(wrong(['a', 'b'], ['a', 'c']).length, 1);
  const lamp = { sku: 'lamp', qty: 2, price: 20 };
  assert.deepEqual(places([lamp], [{ sku: 'sofa', qty: 1, price: 900 }]), ['[0]', '[0]']);
  assert.deepEqual(places([lamp], [{ sku: 'lamp', qty: 1, price: 20 }]), ['[0].qty']);
});

test('$ordered lines up by best fit, so one skipped or added step is one mistake', () => {
  const steps: Json = { $ordered: [{ do: 'find' }, { do: 'send' }, { do: 'remind' }] };
  assert.deepEqual(places(steps, [{ do: 'send' }, { do: 'remind' }]), ['[0]']);
  assert.deepEqual(places(steps, [{ do: 'find' }, { do: 'x' }, { do: 'send' }, { do: 'remind' }]), [
    '[1]',
  ]);
  const reversed: Json = [{ do: 'remind' }, { do: 'send' }, { do: 'find' }];
  assert.deepEqual(places(steps, reversed), ['[0].do', '[2].do'], 'two steps in the wrong place');
});

test('$includes finds what is missing and lets the rest be', () => {
  assert.deepEqual(places({ $includes: ['a', 'b'] }, ['b', 'x', 'y']), ['[0]']);
  assert.ok(!fits({ $includes: [] }, 'not a list'));
});

test('$near counts its edge, also where computers are a hair off', () => {
  assert.ok(fits({ $near: [19.99, 0.01] }, 20));
  assert.ok(fits({ $near: [0.3, 0.1] }, 0.4));
  assert.ok(!fits({ $near: [19.99, 0.01] }, 20.001));
  assert.ok(fits({ $near: [5, 0] }, 5));
});

test('blank text is nothing', () => {
  assert.ok(!fits({ $any: true }, '  '));
  assert.ok(fits({ $none: true }, '  '));
  assert.ok(!fits({ topic: 'x' }, { topic: ' ' }, rules({ topic: 'filled' })));
});

test('null and a field that is not there are the same, and "" is a hint', () => {
  assert.ok(fits({ po: null }, {}));
  const [check] = wrong({ po: null }, { po: '' });
  assert.match(check!.hint!, /"po": "loose"/);
});

test('$new: any name that is not one of these, however it is written', () => {
  const topic: Json = { $new: ['Work', 'Home Repairs'] };
  for (const good of ['Baking', 'Homework']) assert.ok(fits(topic, good), good);
  for (const bad of [
    'work',
    ' WORK. ',
    'homerepairs',
    'Home  repairs',
    ' ',
    '',
    null,
    undefined,
    5,
  ])
    assert.ok(!fits(topic, bad), JSON.stringify(bad));
  assert.match(wrong(topic, 'work')[0]!.why!, /"Work" exists already/);
  assert.ok(fits({ $new: [] }, 'Anything'));
});

test('several $ rules together must all hold, and make one check', () => {
  const brand: Json = { $any: true, $not: 'Nike' };
  assert.ok(fits(brand, 'Asics'));
  assert.equal(wrong(brand, 'Nike').length, 1);
  assert.equal(wrong(brand, null)[0]!.why, 'should be filled in');
  const tags: Json = { $includes: ['a'], $not: { $includes: ['spam'] } };
  assert.ok(fits(tags, ['a', 'b']));
  assert.ok(!fits(tags, ['a', 'spam']));
});

test('$oneOf whole objects says which field of the closest one is wrong', () => {
  const either: Json = { $oneOf: [{ tool: 'a', x: 1, y: 2 }, { tool: 'b' }] };
  assert.ok(fits(either, { tool: 'b' }));
  assert.deepEqual(places(either, { tool: 'a', x: 1, y: 9 }), ['y']);
});

test('loose looks past the writing and nothing else', () => {
  const all = rules({ '*': 'loose' });
  const same: [Json, Json | undefined][] = [
    ['billing', ' "Billing." '],
    ['Ana Ruiz', 'ana  ruiz'],
    [49.98, '49.98'],
    ['8841', 8841],
    [true, 'True'],
    [null, ''],
    [null, undefined],
    [{ a: 1 }, '{"a":"1"}'],
    [['x'], '["X"]'],
    [{ $near: [10, 1] }, '10.5'],
  ];
  for (const [e, a] of same) assert.ok(fits(e, a, all), JSON.stringify([e, a]));
  const other: [Json, Json | undefined][] = [
    ['billing', 'not billing'],
    ['007', 7],
    [5, '5 items'],
    [5, ''],
    [0, null],
    ['C', 'C++'],
    [{ a: 1 }, '{"a":2}'],
    [{ a: 1 }, '{broken'],
    [{ $not: 'Nike' }, 'nike'],
  ];
  for (const [e, a] of other) assert.ok(!fits(e, a, all), JSON.stringify([e, a]));
});

test('time is the same moment, however it is written', () => {
  const at = rules({ '*': 'time' });
  const start = '2026-03-13T15:00:00-07:00';
  for (const a of ['2026-03-13T22:00:00Z', '2026-03-13T22:00Z', '2026-03-13 15:00:00.000-0700'])
    assert.ok(fits(start, a, at), a);
  for (const a of [
    '2026-03-13T15:00:00-08:00',
    '2026-03-13T15:00:00',
    '2026-03-13',
    'Friday',
    '',
    null,
  ])
    assert.ok(!fits(start, a, at), JSON.stringify(a));
  assert.match(wrong(start, '2026-03-13T15:00:00', at)[0]!.why!, /time zone/);
  assert.ok(fits('2026-03-13', '2026-03-13', at));
  assert.ok(!fits('2026-03-02', '2026-02-30', at), 'there is no 30 February');
  assert.ok(fits(null, undefined, at));
});

test('your own rule: true, text that says why, or a mistake in the rule', () => {
  const off = rules({ n: (got, want) => Math.abs(got - want) < 2 || `off by ${got - want}` });
  assert.ok(fits({ n: 5 }, { n: 6 }, off));
  assert.equal(wrong({ n: 5 }, { n: 9 }, off)[0]!.why, 'off by 4');
  const all = rules({ n: (_got, _want, { input, answer }) => answer.n === input.n });
  assert.ok(fits({ n: 0 }, { n: 7 }, all, { n: 7 }));
  const stops = rules({ n: (got) => got.trim() === 'x' });
  assert.match(wrong({ n: 'x' }, {}, stops)[0]!.why!, /your rule stopped/);
  const later = rules({ n: (async () => true) as never });
  assert.match(wrong({ n: 1 }, { n: 1 }, later)[0]!.why!, /should return true/);
});

test('"filled" never softens a rule written in the case', () => {
  const some = rules({ t: 'filled' });
  assert.ok(!fits({ t: { $oneOf: ['a', 'b'] } }, { t: 'c' }, some));
  assert.ok(fits({ t: { $not: 'a' } }, { t: 'c' }, some));
  assert.ok(!fits({ t: { $includes: ['a'] } }, { t: ['b'] }, some));
});

test('"*": "filled" asks it of every field, not of the answer as a whole', () => {
  const some = rules({ '*': 'filled' });
  assert.ok(fits({ a: 'x', b: [{ c: 1 }] }, { a: 'y', b: [{ c: 2 }] }, some));
  assert.deepEqual(places({ a: 'x', b: [{ c: 1 }] }, { a: 'y', b: [{ c: null }] }, some), [
    'b[0].c',
  ]);
});

test('ignoring everything keeps a deeper field that is named, also inside a $ rule', () => {
  const some = rules({ '*': 'ignore', 'i[].k': 'exact' });
  for (const list of ['$includes', '$ordered']) {
    const expected: Json = { i: { [list]: [{ k: 1, title: 'x' }] } };
    assert.ok(fits(expected, { i: [{ k: 1, title: 'y' }] }, some));
    assert.deepEqual(places(expected, { i: [{ k: 2, title: 'x' }] }, some).length > 0, true);
  }
  assert.deepEqual(places({ i: [{ k: 1 }] }, { i: [{ k: 1 }, { k: 2 }, { title: 'z' }] }, some), [
    'i[1].k',
  ]);
});

test('must marks the field and all inside it, and whole items that hold it', () => {
  const must = (...names: string[]): Rules => ({ ...NO_RULES, must: names });
  const marked = (e: Json, a: Json, some: Rules) => wrong(e, a, some).map((c) => c.must === true);
  assert.deepEqual(marked({ a: { b: 1 }, c: 1 }, { a: { b: 2 }, c: 2 }, must('a')), [true, false]);
  const calls: Json = { calls: [{ name: 'find', note: 'x' }] };
  const names = must('calls[].name');
  assert.deepEqual(marked(calls, { calls: [] }, names), [true], 'a skipped action');
  const added: Json = { calls: [{ name: 'find', note: 'x' }, { name: 'delete' }] };
  assert.deepEqual(marked(calls, added, names), [true], 'an invented action');
  assert.deepEqual(marked(calls, { calls: [{ name: 'find', note: 'y' }] }, names), [false]);
});

test('closed: nothing extra, unless it is empty or ignored', () => {
  const some: Rules = { ...NO_RULES, closed: ['calls[].args'] };
  const call = (args: Json): Json => ({ calls: [{ name: 'send', args }], more: 1 });
  const expected: Json = { calls: [{ name: 'send', args: { to: 'Sam' } }] };
  assert.ok(fits(expected, call({ to: 'Sam', cc: null }), some));
  assert.deepEqual(places(expected, call({ to: 'Sam', cc: 'all', bcc: 'x' }), some), [
    'calls[0].args.cc',
    'calls[0].args.bcc',
  ]);
  assert.ok(
    fits(expected, call({ to: 'Sam', cc: 'x' }), {
      ...some,
      grade: { 'calls[].args.cc': 'ignore' },
    }),
  );
  const nothing: Json = { calls: [{ name: 'send', args: {} }] };
  assert.ok(fits(nothing, call({}), some));
  assert.ok(!fits(nothing, call({ to: 'Sam' }), some));
  assert.ok(!fits({ a: 1 }, { a: 1, b: 2 }, { ...NO_RULES, closed: ['*'] }));
});

test('when only the writing differs, the hint names the setting that accepts it', () => {
  const hint = (e: Json, a: Json) => wrong(e, a)[0]!.hint;
  assert.equal(
    hint({ q: 'billing' }, { q: 'Billing' }),
    '"q": "loose" under "grade" would accept this',
  );
  assert.match(hint({ tags: ['a', 'b'] }, { tags: ['a', 'B'] })!, /"tags\[\]": "loose"/);
  assert.match(hint({ t: '2026-03-13T15:00:00Z' }, { t: '2026-03-13T15:00Z' })!, /"t": "time"/);
  assert.match(hint({ args: { a: 1 } }, { args: '{"a":1}' })!, /"args": "loose"/);
  assert.equal(hint({ q: 'billing' }, { q: 'tech' }), undefined);
});

test('a long list is still quick', () => {
  const items = Array.from({ length: 150 }, (_, i) => ({
    id: i,
    kind: `k${i % 7}`,
    on: i % 2 === 0,
  }));
  const started = performance.now();
  assert.ok(fits({ items }, { items: items.toReversed() }));
  assert.ok(performance.now() - started < 5000);
});

test('closed also holds in a case that does not write the object', () => {
  const some: Rules = { ...NO_RULES, closed: ['arguments', 'steps[].args'] };
  const expected: Json = { action: 'hand_over' };
  assert.deepEqual(
    places(expected, { action: 'hand_over', arguments: { refund: 500 }, note: 'x' }, some),
    ['arguments'],
  );
  assert.ok(fits(expected, { action: 'hand_over', arguments: {} }, some), 'empty adds nothing');
  assert.deepEqual(places(expected, { action: 'hand_over', steps: [{ args: { a: 1 } }] }, some), [
    'steps[0].args',
  ]);
  const ignored: Rules = { ...some, grade: { 'arguments.refund': 'ignore' } };
  assert.ok(!fits(expected, { action: 'hand_over', arguments: { refund: 5 } }, ignored));
});

test('a must field that is right is not blamed when the rest makes it another item', () => {
  const must: Rules = { ...NO_RULES, must: ['items[].kind'] };
  const expected: Json = {
    items: [{ kind: 'todo', title: 'Buy milk', due: '2026-03-13', topic: 'Home' }],
  };
  const item = { kind: 'todo', title: 'Get milk', due: null, topic: 'Shopping' };
  const marks = (answer: Json) => wrong(expected, answer, must).map((c) => c.must === true);
  assert.deepEqual(marks({ items: [item] }), [false, false]);
  assert.deepEqual(marks({ items: [{ ...item, kind: 'note' }] }), [true, true]);
  assert.deepEqual(marks({ items: [item, { kind: 'delete' }] }), [false, false, true]);
});

test('loose looks past curly quotes, long dashes and bold, but not past a changed text', () => {
  const all = rules({ '*': 'loose' });
  const same: [Json, Json][] = [
    ["Domino's", 'Domino\u2019s'],
    ['9-5', '9\u20135'],
    ['billing', '**billing**'],
    [null, 'null'],
  ];
  for (const [e, a] of same) assert.ok(fits(e, a, all), JSON.stringify([e, a]));
  const other: [Json, Json][] = [
    ['1.10', 1.1],
    ['A', 'A*'],
    [1250, '1,250'],
  ];
  for (const [e, a] of other) assert.ok(!fits(e, a, all), JSON.stringify([e, a]));
  assert.ok(fits('1.1', 1.1, all));
});

test('$has finds an accent in either form, and a number under loose', () => {
  assert.ok(fits({ $has: 'caf\u00e9' }, 'Un cafe\u0301'));
  assert.ok(!fits({ $has: '42' }, 42));
  assert.ok(fits({ $has: '42' }, 42, rules({ '*': 'loose' })));
});

test('a list that is left out where none was expected gets a hint', () => {
  const [check] = wrong({ tags: [], team: 'x' }, { team: 'x' });
  assert.match(check!.hint!, /"tags": "loose"/);
});
