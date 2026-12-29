/**
 * Compares an answer with a partial expectation written in plain JSON.
 *
 * Only what you write is graded. A field you leave out is not looked at, so an expected
 * `{ "kind": "todo" }` accepts any title. A list holds the same items in any order: each expected
 * item is paired with the answer's item that fits it best. An item that is missing, or was not
 * expected, is one mistake, however many fields it has.
 *
 * The job's `grade` says how a field counts in every case. For one case, write a $ rule in place of
 * a value. Several may stand together, and then all must hold.
 *
 * - `{ "$any": true }`       something is there, whatever it is
 * - `{ "$none": true }`      missing, null, blank or empty
 * - `{ "$oneOf": [a, b] }`   fits any of these
 * - `{ "$not": a }`          doesn't fit this
 * - `{ "$has": "text" }`     text that contains this, in any case
 * - `{ "$near": [n, d] }`    a number within d of n, the edge included
 * - `{ "$new": ["a", "b"] }` filled in, and none of these, however it is written
 * - `{ "$includes": [a] }`   a list holding at least these
 * - `{ "$ordered": [a, b] }` a list of exactly these, in this order
 *
 * A field that `grade` ignores is never graded. Otherwise a $ rule wins over the map, and inside
 * its lists and objects the map works as usual.
 */
import { isLoosely, isNear, isNothing, isObject, isSameMoment, plain, unpack } from './compare.ts';
import { SetupError } from './errors.ts';
import { pairAnyOrder, pairInOrder } from './pairs.ts';
import { didYouMean } from './spelling.ts';
import type { Check, Json, JsonObject, Rule, Rules } from './types.ts';

/** What is said of an own rule that doesn't decide. */
export const NO_VERDICT =
  'your rule should return true, or false, or text that says why it is wrong';

/** How the reason starts when an own rule throws. */
export const RULE_STOPPED = 'your rule stopped with an error';

export const NO_RULES: Rules = { grade: {}, must: [], closed: [] };

/** Everything a check may need besides the two values. */
interface Around {
  rules: Rules;
  all: { input: Json; answer: Json | undefined };
  /** The field that has a $ rule, once inside one. */
  inside?: string;
  /** Only the verdict is needed, so no hints. */
  quick?: true;
  /** The `must` fields of this item were right, though the rest makes it another item. */
  spared?: boolean;
}

export interface Path {
  /** The same for every item of a list: "items[].kind". */
  field: string;
  /** This one: "items[1].kind". */
  at: string;
}

export const keyPath = (p: Path, k: string): Path => ({
  field: p.field ? `${p.field}.${k}` : k,
  at: p.at ? `${p.at}.${k}` : k,
});
export const itemPath = (p: Path, i: number): Path => ({
  field: `${p.field}[]`,
  at: `${p.at}[${i}]`,
});
export const TOP: Path = { field: '', at: '' };

// ---------- the $ rules ----------

type Operators = Partial<Record<(typeof OPERATORS)[number], Json>>;
export const OPERATORS = [
  '$any',
  '$none',
  '$oneOf',
  '$not',
  '$has',
  '$near',
  '$new',
  '$includes',
  '$ordered',
] as const;

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** What each rule needs, and what to write when it isn't that. */
const NEEDS: Record<(typeof OPERATORS)[number], [good: (v: Json) => boolean, write: string]> = {
  $any: [(v) => v === true, '{ "$any": true }. For the opposite, write { "$none": true }'],
  $none: [(v) => v === true, '{ "$none": true }. For the opposite, write { "$any": true }'],
  $oneOf: [(v) => Array.isArray(v) && v.length > 0, 'a list: { "$oneOf": ["red", "blue"] }'],
  $not: [() => true, ''],
  $has: [isText, 'the text to look for: { "$has": "milk" }'],
  $near: [
    (v) =>
      Array.isArray(v) &&
      v.length === 2 &&
      v.every((n) => typeof n === 'number') &&
      (v[1] as number) >= 0,
    'a number and how far off it may be: { "$near": [10, 0.5] }',
  ],
  $new: [
    (v) => Array.isArray(v) && v.every(isText),
    'the names that exist already: { "$new": ["Work", "Home"] }',
  ],
  $includes: [Array.isArray, 'a list: { "$includes": ["a"] }'],
  $ordered: [Array.isArray, 'a list: { "$ordered": ["a", "b"] }'],
};

/** The $ rules an expectation uses, or undefined for a plain value. Throws on a mistake in one. */
export function operatorsOf(expected: Json, at = ''): Operators | undefined {
  if (!isObject(expected)) return undefined;
  const names = Object.keys(expected);
  const found = names.filter((k) => k.startsWith('$'));
  if (!found.length) return undefined;
  const where = at ? ` at ${at}` : '';
  for (const name of found) {
    const needs = NEEDS[name as (typeof OPERATORS)[number]];
    if (!needs)
      throw new SetupError(
        `Unknown operator ${name}${where}.${didYouMean(name, OPERATORS)} There are: ${OPERATORS.join(', ')}`,
      );
    if (!needs[0](expected[name]!)) throw new SetupError(`${name}${where} should be ${needs[1]}`);
  }
  const other = names.find((k) => !k.startsWith('$'));
  if (other)
    throw new SetupError(
      `${found[0]}${where} can't share an object with "${other}". Write it in place of a value: { "${other}": { "${found[0]}": … } }`,
    );
  return expected as Operators;
}

// ---------- which rule counts for a field ----------

/** Whether a name in the job is about this field: the field itself, or something it is part of. */
export const covers = (name: string, field: string): boolean =>
  name === '*' || name === field || field.startsWith(`${name}.`) || field.startsWith(`${name}[]`);

/** The closest name for a field in the map: itself, then what it is part of, then "*". */
const nameFor = (field: string, { grade }: Rules): string =>
  Object.keys(grade)
    .filter((name) => name !== '*' && covers(name, field))
    .sort((a, b) => b.length - a.length)[0] ?? '*';

/** The rule for a field: the closest name wins, and "*" is every field. */
export const ruleFor = (field: string, rules: Rules): Rule =>
  rules.grade[nameFor(field, rules)] ?? 'exact';

/** Whether something inside an ignored field still counts, because the map names it. */
export const countsInside = (field: string, { grade }: Rules): boolean =>
  Object.keys(grade).some(
    (name) =>
      name !== '*' &&
      name !== field &&
      grade[name] !== 'ignore' &&
      (field === '' || covers(field, name)),
  );

/**
 * The rule as it works on this value. "filled" and your own rule judge a field as a whole, so they
 * hold for the field they name and not for its parts. Under "*" they hold for every single value,
 * and for every list of single values.
 */
export function ruleAt(field: string, expected: Json, rules: Rules, inside?: string): Rule {
  const rule = ruleFor(field, rules);
  if (rule !== 'filled' && typeof rule !== 'function') return rule;
  const everywhere = nameFor(field, rules) === '*';
  const branch = Array.isArray(expected) ? expected.some(isBranch) : isObject(expected);
  if (everywhere ? branch && !operatorsOf(expected) : nameFor(field, rules) !== field)
    return 'exact';
  // A $ rule written in the case says more than "filled".
  const written = everywhere ? field.replace(/(\[\])+$/, '') : field;
  return rule === 'filled' && written === inside ? 'exact' : rule;
}

const isBranch = (v: Json): boolean => typeof v === 'object' && v !== null;
const isPlainObject = (v: Json): v is JsonObject => isObject(v) && !operatorsOf(v);

// ---------- grading ----------

/** Whether everything in the expectation holds. */
export const fits = (
  expected: Json,
  actual: Json | undefined,
  rules: Rules = NO_RULES,
  input: Json = null,
): boolean =>
  walk(expected, actual, TOP, { rules, all: { input, answer: actual }, quick: true }).every(isOk);

/** Every check the expectation makes of the answer. `actual` is undefined when there is none. */
export const grade = (
  expected: Json,
  actual: Json | undefined,
  rules: Rules = NO_RULES,
  input: Json = null,
): Check[] => walk(expected, actual, TOP, { rules, all: { input, answer: actual } });

const isOk = (c: Check): boolean => c.ok;
const count = (checks: Check[], ok: boolean): number => checks.filter((c) => c.ok === ok).length;

function walk(expected: Json, actual: Json | undefined, path: Path, around: Around): Check[] {
  const { rules, all, inside } = around;
  const { field } = path;
  const rule = ruleAt(field, expected, rules, inside);
  const operators = operatorsOf(expected, path.at);
  if (rule === 'ignore' && !(isBranch(expected) && countsInside(field, rules))) return [];
  if (operators) return byOperators(expected, operators, actual, path, around);

  const one = (ok: boolean, why?: string): Check[] => [
    check(expected, actual, path, around, ok, why),
  ];
  if (rule === 'filled') {
    const empty = isNothing(expected);
    return one(isNothing(actual) === empty, empty ? 'should be empty' : 'should be filled in');
  }
  if (typeof rule === 'function') {
    try {
      const said: unknown = rule(actual, expected, all);
      if (typeof said !== 'boolean' && typeof said !== 'string') return one(false, NO_VERDICT);
      return one(said === true, typeof said === 'string' ? said : undefined);
    } catch (error) {
      return one(false, `${RULE_STOPPED}: ${(error as Error).message}`);
    }
  }
  if (Array.isArray(expected)) return lists(expected, actual, path, around, {});
  if (isObject(expected)) return objects(expected, actual, path, around);
  if (rule === 'loose') return one(isLoosely(expected, actual));
  if (rule === 'time') {
    const said = isSameMoment(expected, actual);
    return one(said === true, said === true ? undefined : said);
  }
  return one(actual === expected || (expected === null && actual === undefined));
}

/** One check, with the setting that would accept it when only the writing differs. */
function check(
  expected: Json | undefined,
  actual: Json | undefined,
  path: Path,
  around: Around,
  ok: boolean,
  why?: string,
): Check {
  const hint =
    ok || around.quick || expected === undefined ? '' : hintFor(expected, actual, path, around);
  const must = !around.spared && isMust(path.field, ok, expected, actual, around.rules);
  return {
    ...path,
    ok,
    expected,
    actual,
    ...(!ok && why && { why }),
    ...(hint && { hint }),
    ...(must && { must }),
  };
}

function hintFor(expected: Json, actual: Json | undefined, path: Path, around: Around): string {
  const { rules } = around;
  if (ruleAt(path.field, expected, rules, around.inside) !== 'exact') return '';
  const name = path.field || '*';
  const softer = (['loose', 'time'] as const).find((rule) =>
    walk(expected, actual, path, {
      ...around,
      quick: true,
      rules: { ...rules, grade: { ...rules.grade, [name]: rule } },
    }).every(isOk),
  );
  return softer ? `"${name}": "${softer}" under "grade" would accept this` : '';
}

/** A mistake in a whole object or item also counts for the `must` fields it holds. */
function isMust(
  field: string,
  ok: boolean,
  expected: Json | undefined,
  actual: Json | undefined,
  { must }: Rules,
): boolean {
  return must.some((name) => {
    if (covers(name, field)) return true;
    if (ok || !(field === '' || covers(field, name))) return false;
    const parts = name.slice(field.length).match(/\[\]|[^.[\]]+/g) ?? [];
    return holds(expected, parts) || holds(actual, parts);
  });
}

function holds(value: Json | undefined, [part, ...rest]: string[]): boolean {
  if (part === undefined) return value !== undefined;
  if (Array.isArray(value))
    return value.some((v) => holds(v, part === '[]' ? rest : [part, ...rest]));
  if (!isObject(value)) return false;
  if (Object.hasOwn(value, part)) return holds(value[part], rest);
  // What a $ rule holds stands for the value itself.
  return Object.keys(value).some((k) => k.startsWith('$') && holds(value[k], [part, ...rest]));
}

function objects(
  expected: JsonObject,
  answer: Json | undefined,
  path: Path,
  around: Around,
): Check[] {
  const { rules } = around;
  const rule = ruleFor(path.field, rules);
  const actual = rule === 'loose' ? unpack(answer) : answer;
  if (!isObject(actual) && !isNothing(actual) && rule !== 'ignore')
    return [check(expected, actual, path, around, false, 'should be an object')];
  const from = isObject(actual) ? actual : {};
  const get = (k: string) => (Object.hasOwn(from, k) ? from[k] : undefined);
  const checks = Object.entries(expected).flatMap(([k, e]) =>
    walk(e, get(k), keyPath(path, k), around),
  );
  const added = Object.keys(from)
    .filter((k) => !Object.hasOwn(expected, k))
    .flatMap((k) => uninvited(from[k]!, keyPath(path, k), around));
  if (!isClosed(path.field, rules)) return [...checks, ...added];
  // "arguments": {} says that there are none, and that counts too.
  const none = !Object.keys(expected).length && !added.length && rule !== 'ignore';
  return [...checks, ...added, ...(none ? [check(expected, answer, path, around, true)] : [])];
}

const isClosed = (field: string, { closed }: Rules): boolean =>
  closed.some((name) => covers(name, field));

/** What the answer adds in a `closed` place that the case doesn't mention. Empty adds nothing. */
function uninvited(value: Json, path: Path, around: Around): Check[] {
  if (isNothing(value)) return [];
  if (isClosed(path.field, around.rules)) return extra(value, path, around);
  if (!around.rules.closed.some((name) => covers(path.field, name))) return [];
  return Array.isArray(value)
    ? value.flatMap((v, i) => uninvited(v, itemPath(path, i), around))
    : isObject(value)
      ? Object.entries(value).flatMap(([k, v]) => uninvited(v, keyPath(path, k), around))
      : [];
}

function byOperators(
  expected: Json,
  operators: Operators,
  actual: Json | undefined,
  path: Path,
  around: Around,
): Check[] {
  const within: Around = { ...around, inside: path.field };
  const ignored = ruleFor(path.field, around.rules) === 'ignore';
  const loose = ruleFor(path.field, around.rules) === 'loose';
  const inner = (e: Json) => walk(e, actual, path, { ...within, quick: true }).every(isOk);
  const checks: Check[] = [];
  let choices = operators.$oneOf as Json[] | undefined;
  if (choices?.every(isPlainObject)) {
    checks.push(...closest(choices, actual, path, within));
    choices = undefined;
  }
  const { $includes, $ordered } = operators as Record<string, Json[] | undefined>;
  if ($includes) checks.push(...lists($includes, actual, path, within, { more: true }));
  if ($ordered) checks.push(...lists($ordered, actual, path, within, { ordered: true }));
  if (ignored) return checks;

  // The rest judge one value, so together they make one check, with the first reason.
  const said: (string | false)[] = [];
  const need = (ok: boolean, why: string) => said.push(!ok && why);
  const { $any, $none, $not, $has, $near, $new } = operators;
  if ($any) need(!isNothing(actual), 'should be filled in');
  if ($none) need(isNothing(actual), 'should be empty');
  if (choices) need(choices.some(inner), `should be one of ${JSON.stringify(choices)}`);
  if ($not !== undefined) need(!inner($not), `should not be ${JSON.stringify($not)}`);
  if ($has !== undefined) {
    const tidy = (v: Json) => String(v).normalize('NFC').toLowerCase();
    const readable = typeof actual === 'string' || (loose && typeof actual === 'number');
    need(readable && tidy(actual).includes(tidy($has)), `should contain ${JSON.stringify($has)}`);
  }
  if ($near) {
    const [target, distance] = $near as [number, number];
    const text = typeof actual === 'string' && loose ? plain(actual) : '';
    const number = text && isLoosely(Number(text), text) ? Number(text) : actual;
    need(
      typeof number === 'number' && isNear(number, target, distance),
      distance ? `should be within ${distance} of ${target}` : `should be ${target}`,
    );
  }
  if ($new) {
    const bare = (text: string) => plain(text).replaceAll(' ', '');
    const names = $new as string[];
    need(isText(actual), 'should be a new name');
    const known = isText(actual) && names.find((n) => bare(n) === bare(actual));
    need(!known, `should be new, and "${known}" exists already`);
  }
  const why = said.find((s) => s !== false);
  if (said.length)
    checks.push(check(expected, actual, path, around, why === undefined, why || undefined));
  return checks;
}

/** Of several whole objects, the one that comes closest: its fields say what is wrong. */
function closest(choices: Json[], actual: Json | undefined, path: Path, around: Around): Check[] {
  const [best] = choices
    .map((choice) => ({ choice, checks: walk(choice, actual, path, { ...around, quick: true }) }))
    .sort(
      (a, b) =>
        count(a.checks, false) - count(b.checks, false) ||
        count(b.checks, true) - count(a.checks, true),
    );
  return walk(best!.choice, actual, path, around);
}

// ---------- lists ----------

interface ListOptions {
  /** The answer may hold more. */
  more?: boolean;
  ordered?: boolean;
}

function lists(
  expected: Json[],
  answer: Json | undefined,
  path: Path,
  around: Around,
  { more = false, ordered = false }: ListOptions,
): Check[] {
  const rule = ruleFor(path.field, around.rules);
  const actual = rule === 'loose' ? unpack(answer) : answer;
  const one = (ok: boolean, why: string) =>
    rule === 'ignore' ? [] : [check(expected, answer, path, around, ok, why)];
  if (!Array.isArray(actual) && !isNothing(actual) && rule !== 'ignore')
    return one(false, 'should be a list');
  const items = Array.isArray(actual) ? actual : [];
  if (!expected.length && (more || !items.length))
    return one(
      Array.isArray(actual) || rule === 'loose',
      `should be ${more ? 'a' : 'an empty'} list`,
    );

  const quick: Around = { ...around, quick: true };
  const score = expected.map((e) =>
    items.map((a) => closeness(e, a, itemPath(path, 0), quick, more)),
  );
  const found = (ordered ? pairInOrder : pairAnyOrder)(score, items.length);
  // A pair with nothing in common is a missing item and an extra one.
  const partner = found.map((j, i) => (j >= 0 && score[i]![j]! > 0 ? j : -1));
  const added = [...items.keys()].filter((j) => !partner.includes(j));
  // Two different items can still agree on every `must` field, such as the kind. No blame then.
  const spared = new Set<number>();
  const isSpared = (e: Json): boolean => {
    const agrees = (a: Json) => walk(e, a, itemPath(path, 0), quick).every((c) => c.ok || !c.must);
    const j = added.find((j) => !spared.has(j) && agrees(items[j]!));
    if (j !== undefined) spared.add(j);
    return j !== undefined;
  };
  return [
    ...expected.flatMap((e, i) => {
      const j = partner[i]!;
      if (j < 0) return missing(e, itemPath(path, i), { ...around, spared: isSpared(e) });
      const here = itemPath(path, j);
      const checks = walk(e, items[j], here, around);
      // "This item is there" is a check of its own, unless the item is one value.
      const counted = ruleFor(here.field, around.rules) !== 'ignore';
      return counted && !checks.some((c) => c.at === here.at)
        ? [check(e, items[j], here, around, true), ...checks]
        : checks;
    }),
    ...(more ? [] : added).flatMap((j) =>
      extra(items[j]!, itemPath(path, j), { ...around, spared: spared.has(j) }),
    ),
  ];
}

/**
 * How well an item fits: the share of its checks that are right, and among equals the one with
 * fewer mistakes. 0 when these are two different items: more is wrong than right, and saying
 * "one is missing, one is extra" takes fewer mistakes.
 */
function closeness(e: Json, a: Json, path: Path, around: Around, more: boolean): number {
  const checks = walk(e, a, path, around);
  const [right, wrong] = [count(checks, true), count(checks, false)];
  if (wrong > right && wrong > (more ? 0 : 2)) return 0;
  // "Refund" is a likelier partner for "refund" than "login" is, also where neither is right.
  const alike = !right && !isBranch(e) && isLoosely(e, a) ? 0.5 : 0;
  const share = checks.length ? right / checks.length : 1;
  return share + alike + 0.0001 / (1 + wrong);
}

/** One mistake for a whole item, at the first part of it that counts. */
function missing(expected: Json, path: Path, around: Around): Check[] {
  const part = firstCounted(expected, path, around.rules);
  return part ? [check(part.value, undefined, part.path, around, false)] : [];
}

/** One mistake for something that was added. */
function extra(actual: Json, path: Path, around: Around): Check[] {
  const part = firstCounted(actual, path, around.rules);
  return part ? [check(undefined, part.value, part.path, around, false)] : [];
}

function firstCounted(
  value: Json,
  path: Path,
  rules: Rules,
): { value: Json; path: Path } | undefined {
  if (ruleFor(path.field, rules) !== 'ignore') return { value, path };
  if (!countsInside(path.field, rules)) return undefined;
  const parts: [Json, Path][] = Array.isArray(value)
    ? value.map((v, i) => [v, itemPath(path, i)])
    : isObject(value)
      ? Object.entries(value).flatMap(([k, v]): [Json, Path][] =>
          !k.startsWith('$')
            ? [[v, keyPath(path, k)]]
            : k === '$oneOf'
              ? (v as Json[]).map((x) => [x, path])
              : [[v, path]],
        )
      : [];
  for (const [v, p] of parts) {
    const found = firstCounted(v, p, rules);
    if (found) return found;
  }
  return undefined;
}
