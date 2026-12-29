/** Reads a JSON file that a person wrote, and says where a mistake is. */
import { existsSync, readFileSync } from 'node:fs';

import { SetupError } from './errors.ts';
import type { Json } from './types.ts';

/** `name` is what the person calls the file. */
export function readJson(file: string, name: string): Json {
  if (!existsSync(file)) throw new SetupError(`There is no file ${name}`);
  let text: string;
  try {
    text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch (error) {
    throw new SetupError(`${name} can't be read: ${(error as NodeJS.ErrnoException).code}`);
  }
  try {
    return JSON.parse(text) as Json;
  } catch {
    // The words of Node are left out: they show a part of the text, which may be a key.
    throw new SetupError(`${name} can't be read: ${mistakeIn(text)}`);
  }
}

/** One part of JSON, with the space before it: a sign, or a single value. */
const PART =
  /[ \t\r\n]*(?:([[\]{},:])|("(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-f]{4}))*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?|true|false|null)(?![\w.]))/iy;

/** The place of the first mistake, and what is probably wrong there. */
function mistakeIn(text: string): string {
  const open: string[] = [];
  /** What may come now: a value, a name, the ":" after a name, or a comma or the end. */
  let next: 'value' | 'name' | ':' | ',' = 'value';
  let last = '';
  let at = 0;
  for (;;) {
    PART.lastIndex = at;
    const [part = '', sign, value] = PART.exec(text) ?? [];
    const inObject = open.at(-1) === '{';
    if (value && next === 'value') next = ',';
    else if (value?.startsWith('"') && next === 'name') next = ':';
    else if (sign === ':' && next === ':') next = 'value';
    else if (sign === ',' && next === ',' && open.length) next = inObject ? 'name' : 'value';
    else if ((sign === '{' || sign === '[') && next === 'value') {
      open.push(sign);
      next = sign === '{' ? 'name' : 'value';
    } else if (
      sign === (inObject ? '}' : ']') &&
      open.length &&
      (next === ',' || last === open.at(-1))
    ) {
      open.pop();
      next = ',';
    } else {
      const wrong = at + /^\s*/.exec(text.slice(at))![0].length;
      if (wrong === text.length) return 'it ends too early. A } or ] may be missing at the end';
      const lines = text.slice(0, wrong).split('\n');
      const where = `line ${lines.length}, letter ${lines.at(-1)!.length + 1}`;
      if (last === ',' && /[\]}]/.test(text[wrong]!))
        return `${where}: there is a comma too many before the ${text[wrong]}`;
      if (next === ',' && open.length)
        return `${where}: a comma is missing before this, or a " inside a text needs a \\ in front`;
      if (next === ':') return `${where}: a ":" is missing after the name`;
      return `${where} is not proper JSON. Text and names need "double quotes"`;
    }
    last = sign ?? '';
    at += part.length;
  }
}
