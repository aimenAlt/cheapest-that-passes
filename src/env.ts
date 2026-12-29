/** Finds keys: in the environment first, then in a .env file beside the job. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { SetupError } from './errors.ts';
import type { Env } from './types.ts';

/** Only the variables asked for. No other name or value is returned, printed or kept. */
export function readEnv(folder: string, names: string[], from: Env = process.env): Env {
  const missing = names.filter((name) => !from[name]);
  const file = join(folder, '.env');
  const found = missing.length && existsSync(file) ? readFile(file, missing) : {};
  return Object.fromEntries(names.map((name) => [name, from[name] || found[name] || undefined]));
}

function readFile(file: string, names: string[]): Env {
  let text: string;
  try {
    text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    throw new SetupError(
      `${file} is there but can't be read. Check that it is a file you may open.`,
    );
  }
  const found: Env = {};
  // NAME=value, with or without "export" and spaces. The last one wins.
  for (const line of text.split(/\r?\n/)) {
    const [, name = '', value = ''] = /^\s*(?:export\s+)?([\w.-]+)\s*=\s*(.*)$/.exec(line) ?? [];
    if (names.includes(name)) found[name] = plain(value);
  }
  return found;
}

/** Without quotes, and without a comment after the value. A # inside a word belongs to it. */
const plain = (value: string): string =>
  /^(["'])(.*?)\1/.exec(value)?.[2] ?? value.replace(/(^|\s)#.*$/, '').trim();
