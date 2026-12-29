/**
 * Stands in for real models, so that the examples run without a key and cost nothing. A job of your
 * own doesn't need it: it names real models, such as "openai:…", and has no "providers".
 */
import { readFileSync } from 'node:fs';

import type { AskFunction, Case, Json } from '../src/index.ts';

/** Gives the made-up answers in pretend-answers.json: by model, then by the id of the case. */
export function pretend(job: string): AskFunction {
  const read = (file: string) => JSON.parse(readFileSync(new URL(file, job), 'utf8'));
  const cases: Case[] = read('./cases.json');
  const answers: Record<string, Record<string, Json>> = read('./pretend-answers.json');
  const textOf = ({ input }: Case) => (typeof input === 'string' ? input : JSON.stringify(input));
  return async ({ model, instructions, input }) => {
    const { id } = cases.find((c) => textOf(c) === input)!;
    const text = JSON.stringify(answers[model]![id!]);
    return {
      text,
      ending: 'done',
      // About four letters to a token.
      inputTokens: Math.ceil((instructions + input).length / 4),
      outputTokens: Math.ceil(text.length / 4),
    };
  };
}
