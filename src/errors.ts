/** The two kinds of error a person sees. Both say what to do. Neither ever holds a key. */
import { visible } from './table.ts';

/** Something in the job, the files or the command is wrong. Nothing was asked or paid for. */
export class SetupError extends Error {
  override name = 'SetupError';
}

/** What can go wrong with one question, and what follows from it. */
const FAULTS = {
  'key missing': { wholeModel: true },
  'key refused': { wholeModel: true },
  'no credit': { wholeModel: true },
  'no such model': { wholeModel: true },
  /** The company can't use the job's schema. */
  'schema refused': { wholeModel: true },
  /** The model doesn't have this level of thinking. */
  'thinking refused': { wholeModel: true },
  /** The address answers with another address. It isn't followed, so that the key stays here. */
  moved: { wholeModel: true },
  /** No connection was made, so nothing was sent. */
  unreachable: { wholeModel: true, again: true },
  'too long': {},
  'bad request': {},
  /** The company says that the model's own answer was no good. */
  'bad answer': { mayCost: true },
  busy: { again: true },
  timeout: { again: true, mayCost: true },
  network: { again: true, mayCost: true },
  /** The work may have been done before it went wrong. */
  server: { again: true, mayCost: true },
  /** A reply that `read` can't make sense of. */
  unreadable: { mayCost: true },
  'your function': { mayCost: true },
} satisfies Record<string, { wholeModel?: true; again?: true; mayCost?: true }>;

export type Fault = keyof typeof FAULTS;

export interface CallErrorDetails {
  status?: number | undefined;
  waitMs?: number | undefined;
  /** Say so when this one differs from others of its fault. */
  again?: boolean | undefined;
  mayCost?: boolean | undefined;
  got?: string | undefined;
}

/** One question that got no reply. */
export class CallError extends Error {
  override name = 'CallError';
  readonly fault: Fault;
  readonly status?: number;
  /** How long the company asks to wait. */
  readonly waitMs?: number;
  /** Worth trying again. */
  readonly again: boolean;
  /** Every other question to this model would fail too. */
  readonly wholeModel: boolean;
  /** It may have been charged for, so its money stays set aside. */
  readonly mayCost: boolean;
  /** An unreadable reply as it came, with the key hidden. Keep it: a corrected `read` can use it. */
  readonly got?: string;
  /** How many tries for this question may have been charged, this one included. */
  maybeCharged = 0;

  constructor(fault: Fault, message: string, more: CallErrorDetails = {}) {
    super(message);
    const usual: { wholeModel?: true; again?: true; mayCost?: true } = FAULTS[fault];
    this.fault = fault;
    this.again = more.again ?? usual.again ?? false;
    this.wholeModel = usual.wholeModel ?? false;
    this.mayCost = more.mayCost ?? usual.mayCost ?? false;
    if (more.status !== undefined) this.status = more.status;
    if (more.waitMs !== undefined) this.waitMs = more.waitMs;
    if (more.got !== undefined) this.got = more.got;
  }
}

/** By name and not instanceof: a class may come with its own copy of this package. */
const named = (error: unknown, name: string) => error instanceof Error && error.name === name;
export const isCallError = (error: unknown): error is CallError => named(error, 'CallError');
export const isSetupError = (error: unknown): error is SetupError => named(error, 'SetupError');

/** Who was asked what, so that an error can name it. */
export interface Asked {
  /** The company as people know it, or the address. */
  who: string;
  model: string;
  /** The name of the key's variable. */
  key?: string | undefined;
  keyPage?: string | undefined;
  /** The question came with a schema, or with a level of thinking. */
  schema?: boolean | undefined;
  thinking?: string | undefined;
  /** A model on this computer. */
  here?: boolean | undefined;
}

/** Where to make a key, when that is known. */
export const getKey = ({ keyPage }: Pick<Asked, 'keyPage'>): string =>
  keyPage ? ` Make one at ${keyPage}` : '';

/** What a refusing company meant, with the fix. `said` must already have the key hidden. */
export function httpError(
  status: number,
  said: string,
  headers: Headers,
  asked: Asked = { who: 'The company', model: 'the model' },
): CallError {
  const fault = faultOf(status, said, asked);
  const words = theirWords(said);
  const message = `${explain(fault, asked)} (${status}${words && `: ${words}`})`;
  const told = headers.get('x-should-retry');
  return new CallError(fault, message, {
    status,
    waitMs: waitOf(said, headers),
    ...(told === 'false' && { again: false }),
  });
}

/** Companies use the same few numbers for many things, so their words come first. */
function faultOf(status: number, said: string, { schema, thinking }: Asked): Fault {
  const says = (words: RegExp) => words.test(said);
  if (status >= 300 && status < 400) return 'moved';
  if (says(/json_validate_failed/)) return 'bad answer';
  if ([408, 504, 524].includes(status)) return 'timeout';
  if (status >= 500) return 'server';
  if (status === 402 || says(NO_CREDIT)) return 'no credit';
  if (status === 429) return 'busy';
  if (status === 401 || says(/API_KEY_INVALID|(invalid|incorrect)[ _]api[ _]key/i))
    return 'key refused';
  // A question can be turned away for what it says. The key is fine then.
  if (status === 403) return says(/moderation|flagged/i) ? 'bad request' : 'key refused';
  if (status === 413 || says(TOO_LONG)) return 'too long';
  if (status === 404 || says(NO_MODEL)) return 'no such model';
  if (schema && says(/schema|response_?format|output_config\.format/i)) return 'schema refused';
  if (thinking && says(/thinking|effort/i)) return 'thinking refused';
  return 'bad request';
}
const NO_CREDIT =
  /insufficient_quota|insufficient balance|credit_balance|credit balance|billing_(not_active|error)|spend_limit/i;
const TOO_LONG =
  /context_length_exceeded|maximum context length|prompt is too long|token_limit_exceeded|exceeds the maximum number of tokens/i;
const NO_MODEL =
  /model_not_found|model_decommissioned|(unknown|invalid|no such) model|model\b.{0,80}(does not exist|not found)/i;

function explain(fault: Fault, asked: Asked): string {
  const { who, model, key, here, thinking } = asked;
  switch (fault) {
    case 'key refused':
      if (!key)
        return `${who} wants a key, and none was sent. Name one in the provider, such as "key": "ACME_API_KEY", and put the key in .env`;
      return `${who} refused the key${key ? ` in ${key}` : ''}. Check that it is whole, not expired and allowed to use ${model}.${getKey(asked)}`;
    case 'no credit':
      return `${who} says there is no credit left, or a spending limit is reached. Add credit or raise the limit in your account there`;
    case 'no such model':
      return here
        ? `${who} has no model called "${model}". Get it first (with Ollama: ollama pull ${model})`
        : `${who} doesn't know a model called "${model}", or your account can't use it. Check the spelling after the colon`;
    case 'too long':
      return `This question is too long for ${model}. Shorten the input or the instructions, lower "maxTokens", or use a model that reads more`;
    case 'schema refused':
      return `${who} can't use this schema. Most companies want "additionalProperties": false and every field in "required", and don't take every keyword. Change the schema, or leave "schema" out and describe the answer in "instructions"`;
    case 'thinking refused':
      return `${model} can't do "thinking": "${thinking}". Try another level (off, low, medium, high), or leave it out`;
    case 'moved':
      return `${who} sent the question on to another address. It wasn't followed, so your key went nowhere else. Correct the provider's "url"`;
    case 'busy':
      return `${who} is too busy, or you are asking too fast. Wait a little and run it again`;
    case 'timeout':
      return `${who} took too long to answer. Run it again`;
    case 'server':
      return `${who} has a problem on its side. Run it again later`;
    case 'bad answer':
      return `${model} didn't answer with proper JSON`;
    default:
      return `${who} refused this question`;
  }
}

/** The sentence in an error, without the JSON around it. */
function theirWords(said: string): string {
  let words: unknown = said;
  try {
    // deno-lint-ignore no-explicit-any
    const json = JSON.parse(said) as any;
    words = [json?.error?.message, json?.message, json?.error, json?.detail].find(
      (w) => typeof w === 'string',
    );
    words ??= said;
  } catch {
    if (/^\s*</.test(said)) return 'a web page came back';
  }
  const text = visible(String(words).replace(/\s+/g, ' ').trim());
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

/** The wait a company asks for. It says so in one of four ways. */
function waitOf(said: string, headers: Headers): number | undefined {
  const ms = Number(headers.get('retry-after-ms') ?? NaN);
  if (ms >= 0) return ms;
  const after = headers.get('retry-after');
  if (after) {
    const until = Number.isNaN(Number(after)) ? Date.parse(after) - Date.now() : +after * 1000;
    if (!Number.isNaN(until)) return Math.max(until, 0);
  }
  // Google puts it in the reply: "retryDelay": "37s".
  const delay = /"retryDelay":\s*"([\d.]+)s"/.exec(said)?.[1];
  return delay === undefined ? undefined : Number(delay) * 1000;
}
