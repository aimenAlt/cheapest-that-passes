/** Builds a request, sends it once, and reads the reply. The only file that touches a key. */
import { checkKeyName, checkUrl, isHere, isKeyName } from './address.ts';
import { checkHome, companyOf } from './companies.ts';
import { isObject } from './compare.ts';
import { type Asked, CallError, getKey, httpError, isCallError, SetupError } from './errors.ts';
import { hasLimit } from './money.ts';
import type { Provider } from './provider.ts';
import type { AskFunction, Built, Env, JsonObject, Question, ReadyModel, Reply } from './types.ts';

/** `b` laid over `a`, also inside objects. */
const over = (a: JsonObject, b: JsonObject): JsonObject =>
  Object.entries(b).reduce((out, [k, v]) => {
    const old = out[k];
    return { ...out, [k]: isObject(old) && isObject(v) ? over(old, v) : v };
  }, a);

function checkSettings(settings: JsonObject): void {
  if ('model' in settings || 'models' in settings)
    throw new SetupError('"settings" can\'t change the model. Name it in "model", for its own row');
  if ('stream' in settings)
    throw new SetupError('"settings" can\'t have "stream". The whole answer is needed to check it');
}

/** What would be sent, for free. It never holds the key. */
export function build(provider: Provider, question: Question, settings: JsonObject = {}): Built {
  const base = checkUrl(provider.url);
  checkSettings(settings);
  const { thinking, schema, ...rest } = question;
  let asked = question;
  let { path, body } = provider.request(asked);
  if (typeof path !== 'string' || !path.startsWith('/') || !isObject(body))
    throw new SetupError(`request() should return { path: '/…', body: { … } }`);
  const sends = (q: Question) => JSON.stringify(provider.request(q).body);
  if (thinking && sends({ ...rest, ...(schema && { schema }) }) === JSON.stringify(body))
    throw new SetupError(
      `"thinking" changes nothing for ${question.model}. Use "settings" with the company's own words.`,
    );
  // A company that can't take a schema gets it as words. Its class needs no code for that.
  const plain = JSON.stringify(schema);
  if (schema && sends({ ...rest, ...(thinking && { thinking }) }) === JSON.stringify(body)) {
    const instructions = `${question.instructions}\n\nThe answer has to follow this JSON Schema:\n${plain}`;
    asked = { ...question, instructions };
    ({ path, body } = provider.request(asked));
  }
  // Whether the request, with these settings, changes when the longest answer does.
  const limits = (more: JsonObject) =>
    [1, 1_000_000].some((maxTokens) => {
      if (maxTokens === asked.maxTokens) return false;
      try {
        const other = provider.request({ ...asked, maxTokens }).body;
        return JSON.stringify(over(other, more)) !== JSON.stringify(over(body, more));
      } catch {
        return true; // It looks at the number, and doesn't take this one.
      }
    });
  const hasOne = limits(settings) || hasLimit(settings);
  if (!hasOne && limits({}))
    throw new SetupError(
      '"settings" takes away the answer limit, so the money limit can\'t hold. Leave it as it is, and set "maxTokens" in the job',
    );
  const inWords = schema && JSON.stringify(body).includes(JSON.stringify(plain).slice(1, -1));
  return {
    url: base + path,
    body: JSON.stringify(over(body, settings)),
    ...(schema && { schema: inWords ? 'in the words' : 'sent' }),
    ...(!hasOne && { endless: true }),
  };
}

/** Builds a request that can be found again. One that holds the time or a random value can't be. */
export function buildSteady(provider: Provider, question: Question, settings?: JsonObject): Built {
  const now = build(provider, question, settings);
  const later = tomorrow(() => build(provider, question, settings));
  if (now.url + now.body !== later.url + later.body)
    throw new SetupError(
      `request() gives another request each time for ${question.model}, so no answer could be kept. Leave out times and random values`,
    );
  return now;
}

/** Does something with the clock a day, an hour, a minute, a second and a bit ahead. */
function tomorrow<T>(act: () => T): T {
  const real = Date;
  const now = () => real.now() + 90_061_001;
  globalThis.Date = new Proxy(real, {
    construct: (_, given: []) => (given.length ? new real(...given) : new real(now())),
    apply: () => new real(now()).toString(),
    get: (_, name) => (name === 'now' ? now : Reflect.get(real, name)),
  });
  try {
    return act();
  } finally {
    globalThis.Date = real;
  }
}

export interface SendOptions {
  env: Env;
  /** Stands in for the network in a test. */
  fetch?: typeof fetch;
  /** Default two minutes. */
  timeoutMs?: number;
}

/**
 * Takes every key in the environment out of a text, whoever it is for. In an answer, anything shorter
 * than 8 is left: it could be a word of the answer. In an error, from 4 on.
 */
function hider(env: Env, shortest = 8): (text: string) => string {
  const forms = Object.keys(env)
    .filter(isKeyName)
    .map((name) => env[name]?.trim() ?? '')
    .filter((key) => key.length >= shortest)
    .flatMap((key) => [key, JSON.stringify(key).slice(1, -1), encodeURIComponent(key)]);
  const hide = (text: string) => forms.reduce((out, form) => out.replaceAll(form, '***'), text);
  return (text) => {
    try {
      // JSON can spell a key in other ways, such as \u002B for +. Reading it undoes that.
      const plain = JSON.stringify(JSON.parse(text));
      if (hide(plain) !== plain) return hide(plain);
    } catch {
      // Not JSON, so there is only one way to write it.
    }
    return hide(text);
  };
}

/** Stops a question that holds a key, of whatever company. */
export function checkNoKey(env: Env, { url, body }: Built): void {
  if (hider(env)(url + body) !== url + body)
    throw new SetupError(
      'One of your keys is written in the question or the settings. Take it out: nothing was sent',
    );
}

const describe = (provider: Provider, question: Question): Asked => {
  const company = companyOf(provider);
  return {
    who: company?.title ?? new URL(provider.url).host,
    model: question.model,
    key: provider.key,
    keyPage: company?.keyPage,
    schema: question.schema !== undefined,
    thinking: question.thinking,
    here: isHere(provider.url),
  };
};

/** Asks once. Throws a CallError, or a SetupError for a class or an entry that can't work. */
export async function send(
  { provider, settings }: Pick<ReadyModel, 'provider' | 'settings'>,
  question: Question,
  { env, fetch: net = fetch, timeoutMs = 120_000 }: SendOptions,
): Promise<{ got?: string; reply: Reply }> {
  if (typeof provider === 'function')
    return { reply: await call(provider, question, env, timeoutMs) };
  const built = build(provider, question, settings);
  const { url, body } = built;
  const asked = describe(provider, question);
  const name = provider.key;
  checkKeyName(name);
  checkHome(provider);
  const secret = name ? env[name]?.trim() : undefined;
  if (name && !secret) throw new CallError('key missing', `Set ${name} first.${getKey(asked)}`);
  if (secret && !/^[\x21-\x7e]+$/.test(secret))
    throw new CallError(
      'key refused',
      `${name} holds a space, a line break or a letter no key has. Copy the key again`,
    );
  checkNoKey(env, built);
  const hide = hider(env);
  const hideAll = hider(env, 4);
  const headers = { 'content-type': 'application/json', ...(secret && provider.headers(secret)) };
  try {
    new Headers(headers);
  } catch {
    throw new SetupError(
      "headers() gives a header that can't be sent. Its name should have only letters, digits and hyphens",
    );
  }

  let response: Response;
  let got: string;
  try {
    response = await net(url, {
      method: 'POST',
      // Not followed: another address must never get the key.
      redirect: 'manual',
      headers,
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    got = hide(await response.text());
  } catch (error) {
    throw netError(error as Error, asked, timeoutMs, hideAll);
  }
  const { status } = response;
  // A browser hides the number of a redirect, and says 0.
  if (!response.ok) throw httpError(status || 302, hideAll(got), response.headers, asked);
  try {
    return { got, reply: reread(provider, got) };
  } catch (error) {
    if (isCallError(error)) error.message = hideAll(error.message);
    throw error;
  }
}

/** Why there was no reply at all. */
function netError(
  error: Error,
  { who, here }: Asked,
  timeoutMs: number,
  hide: (text: string) => string,
): CallError {
  if (error.name === 'TimeoutError')
    return new CallError(
      'timeout',
      `${who} gave no answer in ${timeoutMs / 1000} seconds. It may still have charged for it. Run it again, or allow more time with --timeout (in code: "timeoutMs")`,
    );
  const cause = error.cause as { code?: string; message?: string } | undefined;
  const why = hide(cause?.code ?? cause?.message ?? error.message);
  // No connection was made, in the words of Node and of Deno.
  if (/ECONNREFUSED|ENOTFOUND|client error \(Connect\)/.test(`${why} ${error.message}`))
    return new CallError(
      'unreachable',
      here
        ? `Nothing answers on this computer at the address of ${who}. Start the program there, and check the port in "url"`
        : `Could not reach ${who}. Check your internet connection and the provider's "url" (${why})`,
    );
  return new CallError('network', `The connection to ${who} was lost: ${why}. Run it again`);
}

/** Asks a plain function, with the same time limit as a company. */
async function call(
  ask: AskFunction,
  question: Question,
  env: Env,
  timeoutMs: number,
): Promise<Reply> {
  const hide = hider(env);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new CallError('timeout', `Your function took over ${timeoutMs / 1000} seconds`)),
      timeoutMs,
    );
  });
  try {
    const reply = tidy(await Promise.race([ask(question), late]), 'Your function');
    return { ...reply, text: hide(reply.text) };
  } catch (error) {
    if (isCallError(error)) throw error;
    const why = error instanceof Error ? error.message : String(error);
    throw new CallError('your function', `Your function failed: ${hider(env, 4)(why)}`);
  } finally {
    clearTimeout(timer);
  }
}

const ENDINGS = ['done', 'cut off', 'refused', 'failed'];

/** Checks what a class or a function returned. A count of 0 is a count nobody made. */
function tidy(reply: Reply, from: string): Reply {
  const { text, ending, inputTokens, outputTokens, dollars } = reply ?? {};
  if (typeof text !== 'string' || !ENDINGS.includes(ending))
    throw new Error(`${from} should return { text: '…', ending: '${ENDINGS.join("' | '")}' }`);
  for (const n of [inputTokens, outputTokens, dollars])
    if (n !== undefined && !(typeof n === 'number' && n >= 0))
      throw new Error(`${from} should give tokens and dollars as numbers, or leave them out`);
  return {
    text,
    ending,
    ...(inputTokens && { inputTokens }),
    ...((outputTokens || (outputTokens === 0 && !text)) && { outputTokens }),
    ...(dollars !== undefined && { dollars }),
  };
}

/** Reads a kept reply with today's class. Free. */
export function reread(provider: Provider, got: string): Reply {
  let json: unknown;
  try {
    json = JSON.parse(got);
  } catch {
    const message = `The reply is not JSON. Check the provider's "url"`;
    throw new CallError('unreadable', message, { got });
  }
  try {
    return tidy(provider.read(json), 'read()');
  } catch (error) {
    if (isCallError(error)) throw error;
    const why = (error as Error).message;
    throw new CallError('unreadable', `The reply could not be read: ${why}`, { got });
  }
}

/** Waits longer than this are for a person to decide. */
const LONGEST_WAIT = 120_000;

/**
 * Tries again, up to four times in all, while an error says that it is worth it. `onRetry` hears of
 * every try that is followed by another: with `mayCost`, that one may have been charged for too. When
 * the last one fails, its `maybeCharged` says how many of them may have been.
 */
export async function patiently<T>(
  attempt: () => Promise<T>,
  sleep = (ms: number) => new Promise<void>((r) => void setTimeout(r, ms)),
  onRetry?: (error: CallError) => void,
): Promise<T> {
  let maybeCharged = 0;
  for (let tries = 1; ; tries++) {
    try {
      return await attempt();
    } catch (error) {
      if (!isCallError(error)) throw error;
      if (error.mayCost) maybeCharged++;
      const wait = error.waitMs ?? 1000 * 3 ** (tries - 1);
      if (!error.again || tries === 4 || wait > LONGEST_WAIT) {
        error.maybeCharged = maybeCharged;
        if (error.again && wait > LONGEST_WAIT)
          error.message += `. It asks to wait ${Math.ceil(wait / 60_000)} minutes`;
        if (tries > 1) error.message += `. Tried ${tries} times`;
        if (tries > 1 && maybeCharged) error.message += `, ${maybeCharged} may have been charged`;
        throw error;
      }
      onRetry?.(error);
      await sleep(wait);
    }
  }
}
