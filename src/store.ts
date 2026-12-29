/** Keeps answers in a file, one JSON object a line, so a run that stops loses nothing. */
import {
  accessSync,
  appendFileSync,
  closeSync,
  constants,
  existsSync,
  openSync,
  readFileSync,
} from 'node:fs';
import { dirname } from 'node:path';

import { SetupError } from './errors.ts';
import type { Kept, Store } from './types.ts';

export function memoryStore(): Store {
  const answers = new Map<string, Kept>();
  return { get: (key) => answers.get(key), put: (kept) => void answers.set(kept.key, kept) };
}

/** How every line starts. */
const START = '{"key":"';

/** One line. Undefined for one that was half written when a run was stopped. */
function readLine(line: string): Kept | undefined {
  if (!line.startsWith(START) && !START.startsWith(line)) throw new Error('not an answer');
  try {
    return JSON.parse(line) as Kept;
  } catch {
    return undefined;
  }
}

/** Finds a file that can't be written before any answer for it is paid for. */
function checkWritable(path: string): void {
  if (!existsSync(dirname(path)))
    throw new SetupError(`There is no folder ${dirname(path)} to keep the answers in`);
  try {
    if (existsSync(path)) closeSync(openSync(path, 'a'));
    else accessSync(dirname(path), constants.W_OK);
  } catch (error) {
    throw new SetupError(
      `${path} can't be used to keep the answers in (${(error as NodeJS.ErrnoException).code}). Make it a file you may write, or name another with --answers`,
    );
  }
}

export function fileStore(path: string): Store {
  checkWritable(path);
  const answers = memoryStore();
  const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
  text.split('\n').forEach((line, i) => {
    if (!line.trim()) return;
    try {
      const kept = readLine(line);
      if (kept) answers.put(kept);
    } catch {
      throw new SetupError(
        `Line ${i + 1} of ${path} is not a kept answer. Use another file, or delete that line.`,
      );
    }
  });
  let newLine = text === '' || text.endsWith('\n') ? '' : '\n';
  return {
    get: answers.get,
    put({ key, ...rest }) {
      const kept = { key, ...rest };
      appendFileSync(path, `${newLine}${JSON.stringify(kept)}\n`);
      newLine = '';
      answers.put(kept);
    },
  };
}
