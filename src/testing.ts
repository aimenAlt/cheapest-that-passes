/** Checks a class of your own, without a key or a network: `cheapest-that-passes/test`. */
import process from 'node:process';

import { checkKeyName } from './address.ts';
import { toProvider } from './companies.ts';
import { isSetupError } from './errors.ts';
import { type build, buildSteady, reread } from './send.ts';
import type { JsonObject, ProviderLike, Question, Reply, Thinking } from './types.ts';

/** A reply the company sends, and what your class should read in it. */
export type Samples = Record<string, { reply: unknown; reads: Reply }>;

const SCHEMA: JsonObject = {
  type: 'object',
  properties: { kind: { type: 'string' } },
  required: ['kind'],
  additionalProperties: false,
};
const QUESTION: Question = {
  model: 'test-model',
  instructions: 'test-instructions',
  input: 'test-input',
  want: 'json',
  maxTokens: 98765,
};
const LEVELS: Thinking[] = ['off', 'low', 'medium', 'high'];

/**
 * Throws, and says what to change, when the class would not work. Give it one real reply of each
 * kind you can find in the company's documentation: a good answer, one that was cut off, a refusal,
 * one with cached tokens, one with thinking, and one without token counts. The first two are needed.
 *
 * It can't tell whether the company still accepts the request. Only a real question can.
 */
export function testProvider(like: ProviderLike, samples: Samples): void {
  const provider = toProvider(like);
  if (typeof provider === 'function')
    throw new Error('A function needs no test like this. Call it with a question and look');
  checkKeyName(provider.key);

  const key = 'made-up-key-for-this-test';
  const real = provider.key ? process.env[provider.key] : undefined;
  // A class that looks the key up by itself is caught with a made-up one.
  if (provider.key) process.env[provider.key] = key;
  try {
    const sent = checkRequest(provider);
    if ([key, real].some((k) => k && sent.includes(k)))
      throw new Error('The key is in the request. Put it in headers(key) only');
  } finally {
    if (provider.key && real === undefined) delete process.env[provider.key];
    else if (provider.key) process.env[provider.key] = real;
  }
  if (provider.key && !JSON.stringify(provider.headers(key)).includes(key))
    throw new Error('headers(key) leaves the key out, so the company would refuse every question');

  const endings = Object.values(samples).map((s) => s.reads.ending);
  for (const ending of ['done', 'cut off'] as const)
    if (!endings.includes(ending)) throw new Error(`Add a sample that reads as "${ending}"`);
  for (const [name, { reply, reads }] of Object.entries(samples)) {
    if (reads.inputTokens === 0 || (reads.outputTokens === 0 && reads.text))
      throw new Error(`"${name}": leave out a count that isn't known. 0 would make it look free`);
    const got = sorted(reread(provider, JSON.stringify(reply)));
    const wanted = sorted(reads);
    if (got !== wanted) throw new Error(`"${name}": read() gave ${got}, and not ${wanted}`);
  }
}

/** In one order and without what is undefined, so that two replies can be compared. */
const sorted = ({ text, ending, inputTokens, outputTokens, dollars }: Reply): string =>
  JSON.stringify({ text, ending, inputTokens, outputTokens, dollars });

/** Tries request() with every kind of question. Returns all that would be sent. */
function checkRequest(provider: Parameters<typeof build>[0]): string {
  const make = (more: Partial<Question> = {}) => buildSteady(provider, { ...QUESTION, ...more });
  const all = [make(), make({ want: 'text' }), make({ schema: SCHEMA })];
  for (const { url, body } of all)
    for (const name of ['model', 'instructions', 'input', 'maxTokens'] as const)
      if (!(url + body).includes(String(QUESTION[name])))
        throw new Error(
          `request() leaves out question.${name}${name === 'maxTokens' ? ', so the money limit could not hold' : ''}`,
        );
  const seen = new Map<string, Thinking>();
  for (const thinking of LEVELS) {
    try {
      const { body } = make({ thinking });
      const same = seen.get(body);
      if (same)
        throw new Error(
          `"thinking" ${same} and ${thinking} give the same request. Throw a SetupError for one of them`,
        );
      seen.set(body, thinking);
    } catch (error) {
      // Saying that a level isn't there is right.
      if (!isSetupError(error)) throw error;
    }
  }
  return JSON.stringify(all) + [...seen.keys()].join('');
}
