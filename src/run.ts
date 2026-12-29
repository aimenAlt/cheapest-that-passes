/** Asks every model every case, keeps each reply, and never pays for the same one twice. */
import { createHash } from 'node:crypto';

import { readAnswer } from './answer.ts';
import { type CallError, isCallError, SetupError } from './errors.ts';
import { ready } from './job.ts';
import { atMost, Budget, changesPrice, costOf, longest, priceFor, upTo } from './money.ts';
import { namesOf } from './prices.ts';
import { cheapest, onItsOwn, score, tooFew, tryFixes } from './score.ts';
import { buildSteady, checkNoKey, patiently, reread, send, type SendOptions } from './send.ts';
import { didYouMean } from './spelling.ts';
import { memoryStore } from './store.ts';
import type {
  Answer,
  Call,
  Job,
  Json,
  Kept,
  Question,
  ReadyCase,
  ReadyJob,
  ReadyModel,
  RunResult,
  Store,
  Trouble,
} from './types.ts';

const questionFor = (job: ReadyJob, m: ReadyModel, c: ReadyCase): Question => ({
  model: m.id,
  instructions: job.instructions,
  input: c.text,
  want: job.want,
  ...(job.schema && { schema: job.schema }),
  maxTokens: job.maxTokens,
  ...(m.thinking && { thinking: m.thinking }),
});

/** Every call the job stands for, in order: models, then cases, then rounds. Free. */
export function callsFor(job: ReadyJob): Call[] {
  return job.models.flatMap((model) =>
    job.cases.flatMap((c) => {
      const question = questionFor(job, model, c);
      const { provider, settings } = model;
      const built =
        typeof provider === 'function' ? undefined : buildSteady(provider, question, settings);
      const what = built
        ? [built.url, built.body]
        : [model.company, String(provider), question, settings];
      return Array.from({ length: job.repeat }, (_, round): Call => {
        const hash = createHash('sha256').update(JSON.stringify([what, round]));
        const key = hash.digest('hex').slice(0, 24);
        return { key, model, case: c, round, question, ...(built && { built }) };
      });
    }),
  );
}

/** The calls whose reply isn't kept yet. Two cases with the same words need one. Free. */
export function missing(job: ReadyJob, store: Store): Call[] {
  const seen = new Set<string>();
  return callsFor(job).filter(({ key }) => {
    if (seen.has(key) || store.get(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The most one call can cost. Undefined when its price or its longest answer isn't known. Free. */
export function mostFor({ model, question, built }: Call): number | undefined {
  const price = priceFor(model);
  // Where nothing costs anything, an endless answer is free too.
  if (!price || (built?.endless && price.input + price.output > 0)) return undefined;
  const body = built?.body ?? JSON.stringify(question);
  return atMost(price, body, longest(JSON.parse(body) as Json, question.maxTokens));
}

/**
 * The rows for which the money limit can't hold, with the reason and the fix. A function isn't one:
 * the run stops once what it says it cost passes the limit.
 */
export function openEnded(calls: Call[]): Map<string, string> {
  const open = calls.filter((c) => c.built && mostFor(c) === undefined);
  return new Map(open.map((c) => [c.model.name, whyOpen(c)]));
}

function whyOpen({ model, built }: Call): string {
  const { name, company, id, settings, own } = model;
  if (built!.endless)
    return `${name} is asked without an answer limit, so one answer can cost any amount. Send question.maxTokens in request()`;
  const priced = (input: number, output: number) =>
    `{ "model": "${company}:${id}", "price": { "input": ${input}, "output": ${output} } }`;
  if (own)
    return `No price is known for ${name}, at an address on this computer. If the model itself runs here, write ${priced(0, 0)}. If that program passes your question on to a company, write what the company asks`;
  const changed = changesPrice(settings);
  const names = namesOf(company);
  const meant = names.includes(id) ? '' : didYouMean(id, names);
  return [
    `No price is known for ${name}${changed ? ` with "${changed}", which changes what it costs` : ''}.${meant}`,
    ...(meant ? ['To see all names: npx cheapest-that-passes models. If the name is right:'] : []),
    `Add the price in the job, in dollars per million tokens: ${priced(1, 5)}`,
  ].join(' ');
}

/** Rows with a question that never fits under the limit, and what to do. They are not asked. */
export function tooDear(calls: Call[], maxDollars: number): Map<string, string> {
  const dear = new Map<string, number>();
  for (const call of calls) {
    const most = mostFor(call) ?? 0;
    const { name } = call.model;
    if (most > maxDollars) dear.set(name, Math.max(most, dear.get(name) ?? 0));
  }
  return new Map(
    [...dear].map(([name, most]) => [
      name,
      `One question to ${name} can cost up to about ${upTo(most)}, more than your limit of $${maxDollars}, so this model isn't asked. Use --max-dollars ${upTo(most).slice(1)} or more, or set a lower "maxTokens" in the job`,
    ]),
  );
}

export interface AskOptions extends SendOptions {
  store: Store;
  /**
   * This run aims to stop before it costs more. Before each call, the most it can cost is set aside.
   * That counts on the price, and on the company keeping to the answer limit: a model that costs more
   * than that is not asked further. A function without a price has no "most": the run stops once what
   * it says it cost passes the limit.
   */
  maxDollars: number;
  /** Ask models whose price or longest answer isn't known too. The limit can't hold for them. */
  unpriced?: boolean;
  /** Calls under way at once. Default 4. */
  atOnce?: number;
  onAnswer?: (done: number, of: number) => void;
  /** Stands in for waiting in a test. */
  sleep?: (ms: number) => Promise<void>;
}

export type Asked = Pick<RunResult, 'spent' | 'uncounted' | 'stopped' | 'trouble'>;

/** This many questions have to fail, with none answered, before a model is left. */
const GIVE_UP = 3;

/** Asks for every missing reply and keeps it. This is the only function that spends money. */
export async function askAll(job: ReadyJob, options: AskOptions): Promise<Asked> {
  const { store, maxDollars, unpriced = false, atOnce = 4, onAnswer, sleep } = options;
  if (typeof maxDollars !== 'number' || !(maxDollars >= 0))
    throw new SetupError('"maxDollars" should be a number of dollars, such as 1');
  const todo = missing(job, store);
  const open = [...openEnded(todo).values()];
  if (open.length && !unpriced)
    throw new SetupError(
      `Nothing was sent, because the money limit can't hold. ${open.join('. ')}`,
    );
  for (const { built } of todo) if (built) checkNoKey(options.env, built);
  const budget = new Budget(maxDollars);
  let trouble: Trouble[] = [];
  /** Models that are not asked any more, that answered at least once, and how often they failed. */
  const left = new Set<ReadyModel>();
  const answered = new Set<ReadyModel>();
  const failed = new Map<ReadyModel, number>();
  /** The dearest call of a model that has no "most", or that can go past it. */
  const dearest = new Map<ReadyModel, number>();
  let next = 0;
  let done = 0;
  let uncounted = 0;
  let stopped = false;
  /** Something that is not about one question or model, such as a full disk. It ends the run. */
  let broken: { error: unknown } | undefined;

  /** One try, with its own money. Undefined when it wasn't sent. */
  const askOnce = async (call: Call): Promise<{ kept: Kept; fault?: CallError } | undefined> => {
    const most = mostFor(call);
    const aside = Math.max(most ?? 0, dearest.get(call.model) ?? 0);
    if (!(await budget.take(aside))) {
      stopped = true;
      return undefined;
    }
    if (broken || left.has(call.model)) {
      budget.settle(aside, 0);
      return undefined;
    }
    const start = performance.now();
    const ms = () => Math.round(performance.now() - start);
    const { key, model } = call;
    const pay = (cost: number | undefined) => {
      if (cost === undefined && most === undefined) uncounted++;
      const paid = cost ?? (most === undefined ? 0 : aside);
      budget.settle(aside, paid);
      if (paid > aside) dearest.set(model, paid);
      if (most === undefined || paid <= aside * 1.000001 || canThinkOn(model)) return;
      leave(
        model,
        `One question cost ${upTo(paid)}, more than the most it should (${upTo(aside)}). The company doesn't keep to "maxTokens", or its price is another one. Not asked further, because the money limit can't hold`,
      );
    };
    try {
      const { got, reply } = await send(model, call.question, options);
      pay(costOf(model, reply));
      // A plain function has no reply of a company behind it.
      const what = got === undefined ? { reply } : { got };
      return { kept: { key, model: model.name, ...what, ms: ms() } };
    } catch (error) {
      pay(isCallError(error) && error.mayCost ? undefined : 0);
      if (!isCallError(error)) throw error;
      const { fault, message, got } = error;
      if (fault === 'bad answer')
        return { kept: { key, model: model.name, badAnswer: message, ms: ms() } };
      // It may be paid for, and a corrected class can read it later.
      if (fault === 'unreadable' && got && isJson(got))
        return { kept: { key, model: model.name, got, ms: ms() }, fault: error };
      throw error;
    }
  };

  /** Asks a model no more, and says only the reason for that. */
  const leave = (model: ReadyModel, message: string) => {
    if (left.has(model)) return;
    left.add(model);
    trouble = trouble.filter((t) => t.model !== model.name);
    trouble.push({ model: model.name, message });
  };
  const dear = tooDear(todo, maxDollars);
  for (const model of job.models) if (dear.has(model.name)) leave(model, dear.get(model.name)!);

  /** Notes a question that failed, and leaves a model that can't be asked. */
  const note = ({ model, case: c }: Call, error: CallError) => {
    if (left.has(model)) return;
    const { wholeModel } = error;
    const message = unread(error);
    const times = (failed.get(model) ?? 0) + 1;
    failed.set(model, times);
    if (wholeModel) leave(model, message);
    else if (times >= GIVE_UP && !answered.has(model))
      leave(model, `Not asked further: its first ${times} questions all failed. ${message}`);
    else trouble.push({ model: model.name, caseId: c.id, message });
  };

  const worker = async () => {
    while (next < todo.length && !stopped && !broken) {
      const call = todo[next++]!;
      if (left.has(call.model)) continue;
      let last: CallError | undefined;
      try {
        const got = await patiently(
          () => askOnce(call),
          sleep,
          (error) => (last = error),
        );
        if (!got) {
          // There was no money left to try once more. Why it needed that should still be said.
          if (last && !broken) note(call, last);
          continue;
        }
        store.put(got.kept);
        if (got.fault) note(call, got.fault);
        else answered.add(call.model);
        onAnswer?.(++done, todo.length);
      } catch (error) {
        if (isCallError(error)) note(call, error);
        else broken ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, atOnce) }, worker));
  if (broken) throw (broken as { error: unknown }).error;
  // Adding and taking away leaves dust, as in 0.30000000000000004.
  const spent = Number(budget.used.toPrecision(12));
  return { spent, ...(uncounted && { uncounted }), stopped, trouble };
}

/** A company that is known not to count thinking in the longest answer. The preview warns of it. */
const canThinkOn = ({ provider }: ReadyModel): boolean =>
  typeof provider !== 'function' && provider.thinksPastLimit === true;

/** What is wrong with a reply that can't be read, and what to do when it was kept. */
const unread = ({ message, got }: CallError): string =>
  got && isJson(got)
    ? `${message}. The reply is kept: correct "read" in your class and run again, for free.`
    : message;

/** A page or half a reply is of no use later, whatever the class does. */
function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * The kept replies, read again with today's classes. A call without one is left out. Also says which
 * can't be read: those are a class's fault, not a wrong answer. Free.
 */
function readKept(job: ReadyJob, store: Store): { answers: Answer[]; trouble: Trouble[] } {
  const answers: Answer[] = [];
  const trouble: Trouble[] = [];
  for (const call of callsFor(job)) {
    const kept = store.get(call.key);
    if (!kept) continue;
    const { ms, got, badAnswer } = kept;
    if (badAnswer !== undefined) {
      answers.push({ call, none: 'notJson', ms });
      continue;
    }
    const { provider } = call.model;
    try {
      const reply =
        got !== undefined && typeof provider !== 'function' ? reread(provider, got) : kept.reply!;
      const cost = costOf(call.model, reply);
      const answer = readAnswer(reply, job.want);
      answers.push({ call, reply, ...answer, ...(cost !== undefined && { dollars: cost }), ms });
    } catch (error) {
      if (!isCallError(error)) throw error;
      trouble.push({ model: call.model.name, caseId: call.case.id, message: unread(error) });
    }
  }
  return { answers, trouble };
}

/** Scores what is kept, and tries the job's fixes. Free. */
export function results(
  job: ReadyJob,
  store: Store,
  asked: Asked = { spent: 0, stopped: false, trouble: [] },
): RunResult {
  const { answers, trouble } = readKept(job, store);
  // What this run has already said isn't said twice.
  const isNew = (t: Trouble) =>
    !asked.trouble.some((o) => o.model === t.model && (!o.caseId || o.caseId === t.caseId));
  const before = score(job, answers);
  const fixes = tryFixes(job, answers);
  const keep = job.fixes.filter((_, i) => fixes[i]!.kept);
  const rows = keep.length ? score(job, answers, keep) : before;
  const best = cheapest(rows);
  const alone = onItsOwn(job, answers, rows);
  return {
    rows,
    before,
    ...(best && { cheapest: best }),
    ...(alone.length && { onItsOwn: alone }),
    ...(tooFew(job.cases) && { tooFew: true }),
    fixes,
    ...asked,
    trouble: [...asked.trouble, ...trouble.filter(isNew)],
  };
}

/** Everything in one call, from your own code. A cases file is looked for in the current folder. */
export async function run(
  job: Job,
  options: { maxDollars: number } & Partial<AskOptions>,
): Promise<RunResult> {
  const checked = ready(job);
  const store = options.store ?? memoryStore();
  const asked = await askAll(checked, { env: process.env, ...options, store });
  return results(checked, store, asked);
}
