/** Which fields a job writes about, and how each one counts. Finds mistakes before money is spent. */
import { isNothing, isObject, moment } from './compare.ts';
import { SetupError } from './errors.ts';
import {
  covers,
  itemPath,
  keyPath,
  operatorsOf,
  type Path,
  ruleAt,
  ruleFor,
  TOP,
} from './grade.ts';
import type { Json, JsonObject, Rule, Rules } from './types.ts';

export interface Field {
  /** As in "items[].title". "" is the whole answer. */
  name: string;
  /** Its rule, the $ rules written in its place, or what it is. */
  how: Exclude<Rule, (...x: never[]) => unknown> | 'own' | 'object' | 'list' | '$';
  /** The $ rules, when `how` is "$". */
  operators?: string[];
  /** Part of something that is judged as a whole, such as one choice of $oneOf. */
  part?: true;
}

/** Every field in one expectation. Throws on anything that could never work. */
export const fieldsOf = (expected: Json, rules: Rules): Field[] => look(expected, TOP, rules);

function look(
  expected: Json,
  path: Path,
  rules: Rules,
  { inside, item }: { inside?: string; item?: true } = {},
): Field[] {
  const at = path.at || 'the answer';
  mustBeJson(expected, at);
  const name = path.field;
  const rule = ruleAt(name, expected, rules, inside);
  const operators = operatorsOf(expected, path.at);
  const ignored = rule === 'ignore';
  const parts = (fields: Field[]): Field[] => fields.map((f) => ({ ...f, part: true }));

  if (operators) {
    const within = { inside: name };
    const items = (list: Json | undefined) =>
      ((list ?? []) as Json[]).flatMap((e, i) =>
        look(e, itemPath(path, i), rules, { ...within, item: true }),
      );
    const choices = ((operators.$oneOf ?? []) as Json[]).map((e) => look(e, path, rules, within));
    if (
      !ignored &&
      choices.some((fields) => fields.every((f) => f.how === 'ignore' || f.how === 'object'))
    )
      throw new SetupError(
        `One choice of $oneOf at ${at} checks nothing, so any answer would pass. Write a field that counts in it`,
      );
    return [
      { name, how: ignored ? 'ignore' : '$', operators: Object.keys(operators) },
      ...items(operators.$includes),
      ...items(operators.$ordered),
      ...parts(choices.flat()),
      ...parts(operators.$not === undefined ? [] : look(operators.$not, path, rules, within)),
    ];
  }

  const whole = rule === 'filled' || typeof rule === 'function';
  const below = Array.isArray(expected)
    ? expected.flatMap((e, i) => look(e, itemPath(path, i), rules, { item: true }))
    : isObject(expected)
      ? Object.entries(expected).flatMap(([k, e]) => look(e, keyPath(path, k), rules))
      : [];
  if (whole) return [{ name, how: rule === 'filled' ? rule : 'own' }, ...parts(below)];
  if (Array.isArray(expected)) return [{ name, how: ignored ? rule : 'list' }, ...below];
  if (isObject(expected)) {
    if (!Object.keys(expected).length && !ignored && !item && !isClosed(name, rules))
      throw new SetupError(emptyObject(name));
    return [{ name, how: ignored ? rule : 'object' }, ...below];
  }
  if (rule === 'time' && !isNothing(expected) && !moment(expected))
    throw new SetupError(
      `${at} has the rule "time", but ${JSON.stringify(expected)} is not a time. Write it as 2026-03-13 or 2026-03-13T15:00:00Z`,
    );
  return [{ name, how: rule }];
}

const isClosed = (name: string, { closed }: Rules) => closed.some((c) => covers(c, name));

const emptyObject = (name: string) =>
  name
    ? `"${name}": {} checks nothing. To say that it holds nothing, add "closed": ["${name}"]. If it doesn't matter, leave it out`
    : '"expect": {} checks nothing. Write at least one field that counts';

function mustBeJson(value: unknown, at: string): void {
  const type = value === null ? 'null' : typeof value;
  const good =
    ['null', 'string', 'boolean'].includes(type) ||
    Number.isFinite(value) ||
    Array.isArray(value) ||
    (type === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value)));
  if (Number.isInteger(value) && !Number.isSafeInteger(value))
    throw new SetupError(
      `${at} is a number too long for a computer to keep exactly. Write it as text, in quotes, and tell the model to do so too`,
    );
  if (good) return;
  const is = type === 'object' ? `a ${(value as object).constructor?.name}` : String(value);
  throw new SetupError(`${at} should be plain JSON: text, a number, a list and so on. It is ${is}`);
}

/** The fields a JSON Schema names, in the same writing. */
export function schemaFields(schema: JsonObject): string[] {
  const names = new Set<string>();
  const visit = (part: Json | undefined, name: string, open: string[]): void => {
    if (!isObject(part)) return;
    const ref = part['$ref'];
    if (typeof ref === 'string' && ref.startsWith('#') && !open.includes(ref)) {
      const keys = ref.split('/').slice(1);
      const there = keys.reduce<Json | undefined>(
        (v, k) => (isObject(v) ? v[k] : undefined),
        schema,
      );
      visit(there, name, [...open, ref]);
    }
    for (const way of ['anyOf', 'oneOf', 'allOf'])
      if (Array.isArray(part[way])) for (const p of part[way]) visit(p, name, open);
    const { properties, items } = part;
    if (isObject(properties))
      for (const [k, p] of Object.entries(properties)) {
        const field = name ? `${name}.${k}` : k;
        names.add(field);
        visit(p, field, open);
      }
    if (isObject(items)) {
      names.add(`${name}[]`);
      visit(items, `${name}[]`, open);
    }
  };
  visit(schema, '', []);
  return [...names];
}

/** Whether anything at this name, or inside it, is graded. */
export const isGraded = (name: string, fields: Field[], rules: Rules): boolean =>
  fields.some((f) => covers(name, f.name) && ruleFor(f.name, rules) !== 'ignore');
