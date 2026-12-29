/** What a run would do, in plain words, before anything is sent. */
import { COMPANIES } from './companies.ts';
import { explain } from './explain.ts';
import { dollars, priceFor } from './money.ts';
import { PRICES_DATE, priceOf } from './prices.ts';
import { missing, mostFor, openEnded, tooDear } from './run.ts';
import { visible } from './table.ts';
import type { Call, Env, ReadyJob, ReadyModel, Store } from './types.ts';

export interface Preview {
  /** Questions that would be sent. Those that lack a key are not in it. */
  questions: number;
  /** What they probably cost. Models without a price are not in it. */
  guess: number;
  /** The most they can cost together. Those of `unpriced` are not in it. */
  most: number;
  /** Rows whose price or longest answer isn't known, your own functions left out. */
  unpriced: string[];
  /** Names of keys that are needed and not set. */
  keysMissing: string[];
  /** For the screen. */
  text: string;
}

/** A name in a job can't start a line of its own, and so say something the tool didn't. */
const oneLine = (text: string) => visible(text).replaceAll('\n', '\\n');
const keyOf = ({ provider }: ReadyModel) =>
  typeof provider === 'function' ? undefined : provider.key;
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);
/** Rounded up, so that it is never less than it says. */
const cents = (d: number) => `about $${(Math.ceil(d * 100) / 100).toFixed(2)}`;

export function preview(job: ReadyJob, store: Store, env: Env, limit?: number): Preview {
  const todo = missing(job, store);
  const hasKey = (m: ReadyModel) => !keyOf(m) || Boolean(env[keyOf(m)!]);
  const calls = todo.filter((c) => hasKey(c.model));
  const models = [...new Set(calls.map((c) => c.model))];
  const keysMissing = [
    ...new Set(todo.flatMap(({ model }) => (hasKey(model) ? [] : [keyOf(model)!]))),
  ];
  const most = sum(calls.map((c) => mostFor(c) ?? 0));
  const guess = sum(calls.map(guessFor));
  const open = openEnded(calls);
  const plan = { questions: calls.length, guess, most, unpriced: [...open.keys()], keysMissing };
  const parts = [
    ['What is checked', ...explain(job)],
    ...(calls.length ? [['Who gets your text', ...places(calls), ...schemaUse(calls)]] : []),
    ...(calls.length
      ? [['What it costs', ...costs(job, todo, calls, plan, open, models, limit)]]
      : []),
    ...(keysMissing.length ? [['Keys that are missing', ...keysMissing.map(getKey)]] : []),
  ];
  const text = parts
    .map(([title, ...lines]) => [title, ...lines.map((l) => `- ${oneLine(l)}`)].join('\n'))
    .join('\n\n');
  return { ...plan, text };
}

/** One line for each place the text goes to: who, where, which key, which models. */
function places(calls: Call[]): string[] {
  const rows = new Map<string, { names: Set<string>; note: string }>();
  for (const { model, built } of calls) {
    const { provider, company } = model;
    let place = 'Your own function, on this computer unless it sends the text on';
    let note = '';
    if (built) {
      const known = Object.hasOwn(COMPANIES, company) ? COMPANIES[company] : undefined;
      const { origin } = new URL(built.url);
      const key = typeof provider === 'function' ? undefined : provider.key;
      place = `${known?.title ?? company}, at ${origin}, ${key ? `with the key in ${key}` : 'without a key'}`;
      if (!known)
        note = model.own
          ? '. This is a program on this computer, which may pass your text on'
          : '. This one is not built in, so check that you know it';
    }
    const row = rows.get(place) ?? { names: new Set(), note };
    rows.set(place, row);
    row.names.add(model.name);
  }
  return [...rows].map(([place, { names, note }]) => `${place}: ${[...names].join(', ')}${note}`);
}

/** Only what a person wouldn't expect: a schema that isn't sent as one. */
function schemaUse(calls: Call[]): string[] {
  const inWords = calls.filter((c) => c.built?.schema === 'in the words').map((c) => c.model.name);
  return inWords.length
    ? [`Your schema goes in the instructions for ${[...new Set(inWords)].join(', ')}`]
    : [];
}

function costs(
  job: ReadyJob,
  todo: Call[],
  calls: Call[],
  { questions, guess, most, unpriced }: Omit<Preview, 'text'>,
  open: Map<string, string>,
  models: ReadyModel[],
  limit: number | undefined,
): string[] {
  const asked = `${count(questions, 'question')}: ${count(models.length, 'model')}, ${count(job.cases.length, 'case')}${job.repeat > 1 ? `, ${job.repeat} times each` : ''}`;
  const kept = job.models.length * job.cases.length * job.repeat - todo.length;
  const priced = models.filter((m) => priceFor(m) && !open.has(m.name));
  const listed = priced.some((m) => m.price === priceOf(m.company, m.id));
  const code = models.filter((m) => !priceFor(m) && typeof m.provider === 'function');
  const unbound = models.filter(
    ({ provider, thinking }) =>
      typeof provider !== 'function' && provider.thinksPastLimit && thinking !== 'off',
  );
  return [
    asked,
    ...(kept > 0 ? [`${count(kept, 'answer')} already here, not asked or paid for again`] : []),
    ...(!priced.length
      ? []
      : most === 0
        ? ['Nothing: their price is 0']
        : [
            `Probably ${guess < 0.01 ? 'less than $0.01' : cents(guess)}, guessed from the length of your text. Thinking costs more`,
            `At most ${cents(most)}${unpriced.length ? ' for the models with a known price' : ''}`,
          ]),
    ...tooDear(calls, limit ?? Infinity).values(),
    ...(limit !== undefined && most > limit
      ? [
          `It aims to stop before your limit of $${limit}, so it may not finish. --max-dollars changes that`,
        ]
      : []),
    ...(unbound.length
      ? [
          `The answer limit doesn't cover thinking for ${unbound.map((m) => m.name).join(', ')}, so a run can cost more than your limit. "thinking": "off" prevents that, where the model has it`,
        ]
      : []),
    ...(listed ? [`Prices are from ${PRICES_DATE}`] : []),
    ...[...open.values()].map((why) => `Your limit can't hold for every model. ${why}`),
    ...(code.length
      ? [`What your own function costs is not known: ${code.map((m) => m.name).join(', ')}`]
      : []),
  ];
}

function getKey(key: string): string {
  const home = Object.values(COMPANIES).find((c) => c.provider.key === key);
  const where = home?.keyPage ? ` Get one at ${home.keyPage}` : '';
  return `${key} is not set, so its models can't be asked. Put ${key}=your-key in a file called .env beside the job.${where}`;
}

/** About four letters to a token, and an answer as long as the one you expect. */
function guessFor({ model, built, question, case: c }: Call): number {
  const price = priceFor(model);
  if (!price) return 0;
  const sent = built?.body ?? JSON.stringify(question);
  const answer = Math.min(JSON.stringify(c.expect).length / 4 + 10, question.maxTokens);
  return dollars(price, sent.length / 4, answer);
}
