/** Compares two single values: exactly, loosely, or as moments in time. */
import type { Json, JsonObject } from './types.ts';

export const isObject = (v: unknown): v is JsonObject =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Missing, null, blank text, or an empty list or object. */
export const isNothing = (v: Json | undefined): boolean =>
  v === undefined ||
  v === null ||
  (typeof v === 'string' && !v.trim()) ||
  (typeof v === 'object' && !Object.keys(v).length);

/**
 * Text without what `loose` looks past: capitals, extra spaces, quotes or ** around it, end
 * punctuation, and which kind of quote or dash it uses.
 */
export function plain(text: string): string {
  const tidy = text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\*\*(.+)\*\*$/, '$1');
  const bare = tidy.replace(/^["']+/, '').replace(/[\s.,;:!?…"']+$/, '');
  return bare || tidy;
}

/** The same but for the writing: "Billing." for "billing", "49.98" for 49.98, "" for null. */
export function isLoosely(expected: Json, actual: Json | undefined): boolean {
  if (expected === null)
    return isNothing(actual) || (typeof actual === 'string' && plain(actual) === 'null');
  if (typeof expected === 'string' && typeof actual === 'string')
    return plain(expected) === plain(actual);
  // "1.10" may be a version, and is not the number 1.1. The number 1.1 may be written as "1.10".
  if (typeof expected === 'string' && typeof actual === 'number')
    return plain(expected) === String(actual);
  // One is text and the other a number or true/false. "007" is a code, not the number 7.
  const [text, value] = typeof expected === 'string' ? [expected, actual] : [actual, expected];
  if (typeof text !== 'string') return expected === actual;
  if (typeof value === 'number')
    return /^-?(0|[1-9]\d*)(\.\d+)?$/.test(plain(text)) && Number(plain(text)) === value;
  return typeof value === 'boolean' && plain(text) === String(value);
}

/** JSON that came as text, read. Models often write a tool's arguments this way. */
export function unpack(value: Json | undefined): Json | undefined {
  if (typeof value !== 'string' || !/^\s*[[{]/.test(value)) return value;
  try {
    return JSON.parse(value) as Json;
  } catch {
    return value;
  }
}

/** "2026-03-13", with or without a time of day and a time zone. */
const TIME =
  /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:\.(\d+))?)?\s?(Z|[+-]\d\d(?::?\d\d)?)?)?$/i;

export interface Moment {
  ms: number;
  /** How much was said. Two moments can only be compared when both say the same much. */
  says: 'day' | 'time' | 'time and zone';
}

/** The moment some text names, or undefined. Never uses this computer's own time zone. */
export function moment(value: Json | undefined): Moment | undefined {
  const found = typeof value === 'string' && TIME.exec(value.trim());
  if (!found) return undefined;
  const [year, month, day, hour, minute, second] = found.slice(1, 7).map((x) => Number(x ?? 0)) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  // 30 February would become 2 March.
  const real = date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  if (!real || hour > 23 || minute > 59 || second > 59) return undefined;
  date.setUTCHours(hour, minute, second, Number((found[7] ?? '').padEnd(3, '0').slice(0, 3)));
  const zone = found[8];
  if (!zone) return { ms: date.getTime(), says: found[4] ? 'time' : 'day' };
  const [h, m] = [Number(zone.slice(1, 3)), Number(zone.slice(3).replace(':', ''))];
  const ahead = /z/i.test(zone) ? 0 : (zone[0] === '-' ? -1 : 1) * (h * 60 + m);
  return { ms: date.getTime() - ahead * 60_000, says: 'time and zone' };
}

const SAYS = {
  day: 'should be a day without a time',
  time: 'should have a time and no time zone',
  'time and zone': 'should have a time and a time zone, such as 2026-03-13T15:00:00Z',
};

/** True, or why they are not the same moment. */
export function isSameMoment(expected: Json, actual: Json | undefined): true | string | undefined {
  if (expected === null) return isNothing(actual) || undefined;
  const [want, got] = [moment(expected), moment(actual)];
  if (!want || isNothing(actual)) return undefined;
  if (!got) return 'should be a date or time, such as 2026-03-13 or 2026-03-13T15:00:00Z';
  if (want.says !== got.says) return SAYS[want.says];
  return want.ms === got.ms || undefined;
}

/** Whether a number is within a distance. The edge counts: 20 is within 0.01 of 19.99. */
export function isNear(actual: number, target: number, distance: number): boolean {
  // 20 - 19.99 is 0.010000000000001563 to a computer.
  const dust = 8 * Number.EPSILON * Math.max(Math.abs(actual), Math.abs(target), distance);
  return Math.abs(actual - target) <= distance + dust;
}
