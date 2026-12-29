/** One question to any model of any company, for your own product. */
import { readAnswer } from './answer.ts';
import { SetupError } from './errors.ts';
import { DEFAULTS, inputText, onlyKnown, readyModel } from './job.ts';
import { costOf } from './money.ts';
import { applyFixes } from './score.ts';
import { patiently, send, type SendOptions } from './send.ts';
import type {
  Fix,
  Json,
  JsonObject,
  ModelEntry,
  NoAnswer,
  ProviderLike,
  Question,
  Reply,
} from './types.ts';

export interface AskQuestion {
  instructions: string;
  input: Json;
  schema?: JsonObject;
  /** Default: JSON. Use "text" when every expected answer in your job is plain text. */
  want?: Question['want'];
  /** Default 2000. */
  maxTokens?: number;
}

export interface AskSettings extends Partial<SendOptions> {
  /** The same as in the job. */
  providers?: Record<string, ProviderLike>;
  /** The fixes that were worth keeping. */
  fixes?: Fix[];
}

export interface Asking extends Reply {
  /** The answer, with the fixes applied. Missing when there is none to use. */
  json?: Json;
  /** Why there is no `json`, in plain words. */
  why?: string;
  /** Tries before this answer that failed and may have been charged. They are not in `dollars`. */
  alsoCharged?: number;
}

const why = (none: NoAnswer, maxTokens: number): string =>
  ({
    cutOff: `The answer was cut off. Raise "maxTokens" (now ${maxTokens}).`,
    refused: 'The model refused to answer.',
    notJson: 'The answer is not JSON. What it said is in "text".',
    failed: 'The company sent no usable answer.',
  })[none];

const QUESTION = ['instructions', 'input', 'schema', 'want', 'maxTokens'];

function check(model: string, asked: AskQuestion, maxTokens: number): void {
  const { instructions, input } = asked;
  onlyKnown(asked, QUESTION, 'the question', (name, value) =>
    ['thinking', 'settings', 'price'].includes(name)
      ? ` It goes with the model: { "model": "${model}", "${name}": ${JSON.stringify(value)} }.`
      : '',
  );
  if (typeof instructions !== 'string')
    throw new SetupError('"instructions" should be the text for the model');
  if (input === undefined)
    throw new SetupError('"input" is missing: it is what the model works on');
  if (!Number.isInteger(maxTokens) || maxTokens < 1)
    throw new SetupError('"maxTokens" should be a whole number above 0');
}

/**
 * Sends the same request as a run does, with the same settings and fixes.
 *
 * ```ts
 * const { json, why } = await ask('anthropic:model-name', { instructions, input, schema });
 * if (json === undefined) console.log(why);
 * ```
 *
 * Throws a CallError when there is no reply at all, such as for a bad key, and a SetupError when
 * the question, a setting or a fix is wrong. Both say what to do.
 */
export async function ask(
  model: string | ModelEntry,
  asked: AskQuestion,
  { providers, fixes = [], env = process.env, ...rest }: AskSettings = {},
): Promise<Asking> {
  const { instructions, input, schema, want = 'json', maxTokens = DEFAULTS.maxTokens } = asked;
  const entry = readyModel(model, providers);
  check(`${entry.company}:${entry.id}`, asked, maxTokens);
  const question: Question = {
    model: entry.id,
    instructions,
    input: inputText(input),
    want,
    ...(schema && { schema }),
    maxTokens,
    ...(entry.thinking && { thinking: entry.thinking }),
  };
  let alsoCharged = 0;
  const sent = await patiently(
    () => send(entry, question, { env, ...rest }),
    undefined,
    (error) => void (error.mayCost && alsoCharged++),
  );
  // The company's own 0 is not passed on: it means unknown.
  const { dollars: _, ...reply } = sent.reply;
  const cost = costOf(entry, sent.reply);
  const answer = readAnswer(sent.reply, want);
  return {
    ...reply,
    ...(cost !== undefined && { dollars: cost }),
    ...(alsoCharged && { alsoCharged }),
    ...('json' in answer
      ? { json: applyFixes(fixes, answer.json, input) }
      : { why: why(answer.none, maxTokens) }),
  };
}
