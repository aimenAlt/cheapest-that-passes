/** What a reply says, ready to grade. */
import { isDeepStrictEqual } from 'node:util';

import { isObject } from './compare.ts';
import type { Json, NoAnswer, Question, Reply } from './types.ts';

/** The answer in a reply, or why there is none. Only a finished reply can hold an answer. */
export function readAnswer(
  reply: Reply,
  want: Question['want'],
): { json: Json } | { none: NoAnswer } {
  if (reply.ending === 'cut off') return { none: 'cutOff' };
  if (reply.ending !== 'done') return { none: reply.ending };
  if (want === 'text') return { json: reply.text };
  const json = findJson(reply.text);
  return json === undefined ? { none: 'notJson' } : { json };
}

function parse(text: string): Json | undefined {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return undefined;
  }
}

/**
 * The JSON in a text: all of it, or the one object or list with words around it. Two different ones
 * are no answer, because choosing would be a guess. But a list beside an object is mostly a mark
 * such as [1].
 */
function findJson(text: string): Json | undefined {
  const whole = parse(text);
  if (whole !== undefined) return whole;
  const found = blocks(text)
    .map(parse)
    .filter((v) => v !== undefined);
  const objects = found.filter(isObject);
  const [first, ...rest] = objects.length ? objects : found;
  if (first !== undefined)
    return rest.every((v) => isDeepStrictEqual(v, first)) ? first : undefined;
  // A single value, such as "billing", can only be told from the words around it by a code fence.
  const fenced = /```(?:json)?\s*([^`{[]*)```/.exec(text)?.[1];
  return fenced === undefined ? undefined : parse(fenced);
}

/** Every outermost {…} and […] in a text. Brackets inside a "string" don't count. */
function blocks(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = depth > 0;
    else if (c === '{' || c === '[') {
      if (!depth++) start = i;
    } else if ((c === '}' || c === ']') && depth && !--depth) out.push(text.slice(start, i + 1));
  }
  // A bracket that never closes, and doesn't begin like JSON, is only a sign, as in ":{".
  const isSign = depth > 0 && !/^\{\s*"|^\[\s*[[{"\d-]/.test(text.slice(start, start + 50));
  return isSign ? [...out, ...blocks(text.slice(start + 1))] : out;
}
