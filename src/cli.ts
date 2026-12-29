#!/usr/bin/env node
/** The command line. See `--help`. */
import { existsSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { parseArgs } from 'node:util';

import { isCallError, isSetupError, SetupError } from './errors.ts';
import { companyOf } from './companies.ts';
import { readEnv } from './env.ts';
import { init } from './init.ts';
import { load } from './job.ts';
import { models } from './models.ts';
import { preview } from './preview.ts';
import * as report from './report.ts';
import { askAll, type Asked, missing, results } from './run.ts';
import { passes } from './score.ts';
import { fileStore } from './store.ts';
import { didYouMean } from './spelling.ts';
import { visible, wrap } from './table.ts';
import type { ReadyJob, RunResult, Store } from './types.ts';
import { type KeyTrip, mayTravel, saysYes, unknownTrips } from './yes.ts';

const HELP = `Find the cheapest AI model that gets your examples right.

  cheapest-that-passes init           write a first job.json
  cheapest-that-passes job.json       show what a run would do, then ask whether to go
  cheapest-that-passes models [name]  list the models and prices it knows

  --max-dollars N   stop before about this much is spent (default 1)
  --yes             don't ask, go. Needs --max-dollars
  --trust URL       send a key from your environment to this address, which isn't built in
  --misses          show everything each model got wrong, not only the first few
  --timeout N       wait this many seconds for an answer (default 120)
  --answers FILE    where answers are kept (default: the job's name with .answers.jsonl)

Nothing is sent before you say yes. But a job.ts is a program: it runs as soon as it is loaded, before
any question. Don't open one from someone you don't trust.`;

/** The screen's width in letters. Without a screen, lines stay whole. */
const width = process.stdout.columns || Infinity;
const print = (text: string) => console.log(visible(text));
const say = (text: string) => print(`${wrap(text, width)}\n`);

const OPTIONS = {
  yes: { type: 'boolean' },
  'max-dollars': { type: 'string' },
  answers: { type: 'string' },
  misses: { type: 'boolean' },
  timeout: { type: 'string' },
  trust: { type: 'string', multiple: true },
  help: { type: 'boolean', short: 'h' },
} as const;

function readArgs() {
  try {
    return parseArgs({ allowPositionals: true, options: OPTIONS });
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    const name = /'(-[^' ]*)/.exec(message)?.[1];
    const names = Object.keys(OPTIONS).map((option) => `--${option}`);
    const said =
      code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' && name
        ? `There is no option ${name}.${didYouMean(name, names)}`
        : message;
    throw new SetupError(`${said}\n--help shows what there is.`);
  }
}

async function main(): Promise<number> {
  const { values, positionals } = readArgs();
  const [file, search = '', ...rest] = positionals;
  if (values.help || !file) {
    print(HELP);
    return values.help ? 0 : 1;
  }
  if (rest.length || (search && file !== 'models'))
    throw new SetupError(`One job at a time: "${rest[0] ?? search}" is one too many.`);
  if (file === 'init') {
    print(wrap(init('.', process.env), width));
    return 0;
  }
  if (file === 'models') {
    print(models(search, process.env, width));
    return 0;
  }
  const command = didYouMean(file, ['init', 'models']);
  if (command && !file.includes('.') && !existsSync(file))
    throw new SetupError(`There is no file ${file}.${command}`);
  const limit = values['max-dollars'];
  const maxDollars = Number(limit ?? 1);
  if (!(maxDollars > 0 && maxDollars < Infinity))
    throw new SetupError(`--max-dollars needs a number above 0, such as 0.50, and not "${limit}"`);
  const seconds = Number(values.timeout ?? 120);
  // A timer can't count further than about 24 days.
  if (!(seconds > 0 && seconds <= 2_000_000))
    throw new SetupError(
      `--timeout needs a number of seconds, such as 300, and not "${values.timeout}"`,
    );
  if (values.yes && limit === undefined)
    throw new SetupError(
      '--yes needs a limit too, since nobody is asked. For example: --yes --max-dollars 1',
    );

  const job = await load(file);
  const store = fileStore(values.answers ?? `${file.replace(/\.\w+$/, '')}.answers.jsonl`);
  const names = job.models.flatMap(({ provider }) =>
    typeof provider !== 'function' && provider.key ? [provider.key] : [],
  );
  // The rest of the environment is only looked at to hide the keys in it.
  const env = { ...process.env, ...readEnv(dirname(file), names) };
  if (!file.endsWith('.json'))
    say(`${file} is a program, and it has already run. Only a job.json is safe to look at first.`);
  const plan = preview(job, store, env, maxDollars);
  if (plan.questions || plan.keysMissing.length) say(plan.text);

  let asked: Asked | undefined;
  const trips = keyTrips(job, store);
  const trusted = values.trust ?? [];
  if (plan.questions) {
    const [trip] = unknownTrips(trips, trusted);
    if (values.yes && trip)
      throw new SetupError(
        `Nothing was sent. ${trip.key} is set in your environment, and this job sends it to ${trip.address}, which is not built in. --yes doesn't cover that. If you know this address, add --trust ${trip.address}`,
      );
    if (!values.yes && !process.stdin.isTTY)
      say('Nothing was sent. In a script, add --yes --max-dollars 1.');
    else if (
      values.yes ||
      ((await mayTravel(trips, trusted, process.stdin, process.stdout)) &&
        (await saysYes(process.stdin, process.stdout)))
    ) {
      asked = await askAll(job, {
        store,
        env,
        maxDollars,
        timeoutMs: seconds * 1000,
        unpriced: !values.yes,
        ...(process.stderr.isTTY && { onAnswer: progress }),
      });
      if (process.stderr.isTTY) process.stderr.write('\n\n');
    } else say('Nothing was sent.');
  }
  const result = results(job, store, asked);
  sayAsked(result, maxDollars);
  return sayResults(job, basename(file), result, values.misses);
}

/**
 * Keys that this run would take from the environment to an address that isn't built in. One in the
 * .env beside the job isn't one of them: you put it there for this job.
 */
function keyTrips(job: ReadyJob, store: Store): KeyTrip[] {
  const trips = new Map<string, KeyTrip>();
  for (const { model } of missing(job, store)) {
    const { provider } = model;
    if (typeof provider === 'function' || !provider.key || companyOf(provider)) continue;
    if (!process.env[provider.key]) continue;
    const { origin: address } = new URL(provider.url);
    trips.set(`${provider.key} ${address}`, { key: provider.key, address });
  }
  return [...trips.values()];
}

/** One line that counts up, so that a long run doesn't look stuck. */
const progress = (done: number, of: number) =>
  void process.stderr.write(`\r${done} of ${of} answered`);

/** What went wrong, also with answers kept from earlier runs, and what it cost. */
function sayAsked({ trouble, stopped, spent, uncounted }: RunResult, maxDollars: number): void {
  for (const t of trouble) say(`${t.model}${t.caseId ? `, case ${t.caseId}` : ''}: ${t.message}`);
  if (stopped)
    say(
      `Stopped before the $${maxDollars} limit. Run it again to go on: the answers so far are kept. --max-dollars changes the limit.`,
    );
  if (spent > 0) say(`This run cost at most about $${Number(spent.toPrecision(2))}.`);
  if (uncounted)
    say(
      `Nobody knows what ${uncounted === 1 ? '1 call' : `${uncounted} calls`} cost, so ${uncounted === 1 ? 'it is' : 'they are'} not counted.`,
    );
}

/** Prints the report. Returns 0 when a model passes. */
function sayResults(job: ReadyJob, file: string, result: RunResult, allMisses = false): number {
  if (result.rows.every((r) => !r.results.length)) return 1;
  if (result.fixes.length) {
    say('Without fixes');
    print(`${report.rows(result.before, width)}\n`);
    say('Your fixes, added one by one');
    print(`${report.fixes(result.fixes, width)}\n`);
    say('With the fixes worth keeping');
  }
  print(`${report.rows(result.rows, width)}\n`);
  const notes = report.notes(result.rows);
  if (notes) say(notes);
  say('How often each field was right');
  print(`${report.fields(result.rows, width)}\n`);
  for (const s of result.rows) {
    const wrong = report.misses(s, allMisses ? Infinity : 3);
    if (wrong) say(`What ${s.model} got wrong\n${wrong}`);
  }
  say(report.sentence(result));
  const code = report.code(result, job, file);
  if (code) print(code);
  return result.cheapest || result.rows.some(passes) ? 0 : 1;
}

main().then(
  (code) => void (process.exitCode = code),
  (error: Error) => {
    // Words for a person. Anything else is a fault of ours, and needs its details.
    const details = error.stack ?? String(error);
    const known = isSetupError(error) || isCallError(error);
    console.error(visible(known ? wrap(error.message, width) : details));
    process.exitCode = 1;
  },
);
