/** Reads a job, checks it, and fills in what was left out. Every mistake is named before money is spent. */
import { existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

import { isHere } from './address.ts';
import { findProvider } from './companies.ts';
import { isObject } from './compare.ts';
import { SetupError } from './errors.ts';
import { fieldsOf, isGraded, schemaFields } from './fields.ts';
import { covers, fits, grade, NO_VERDICT, operatorsOf, RULE_STOPPED } from './grade.ts';
import { changesPrice } from './money.ts';
import { priceOf } from './prices.ts';
import { readJson } from './read-json.ts';
import { didYouMean } from './spelling.ts';
import type {
  Case,
  Job,
  Json,
  ModelEntry,
  ProviderLike,
  ReadyCase,
  ReadyJob,
  ReadyModel,
  Rules,
} from './types.ts';

export const DEFAULTS = { pass: 0.9, repeat: 1, maxTokens: 2000 };

/** Gives your editor the names and types of every setting. */
export const defineJob = (job: Job): Job => job;

/** An input as it is sent: text as it is, anything else as JSON. */
export const inputText = (input: Json): string =>
  typeof input === 'string' ? input : JSON.stringify(input);

/** Reads a job file: TypeScript, JavaScript or JSON. */
export async function load(path: string): Promise<ReadyJob> {
  const file = resolve(path);
  if (!existsSync(file)) throw new SetupError(`There is no file ${path}`);
  const job = file.endsWith('.json')
    ? (readJson(file, path) as unknown as Job)
    : await importJob(file, path);
  if (!job)
    throw new SetupError(`${path} should have a default export: export default defineJob({ … })`);
  return ready(job, dirname(file));
}

/** Runs a job.ts. What stops it from loading is said without the insides of Node. */
async function importJob(file: string, name: string): Promise<Job | undefined> {
  try {
    return ((await import(pathToFileURL(file).href)) as { default?: Job }).default;
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    const missing = code === 'ERR_MODULE_NOT_FOUND';
    // `npx` can run a job.json by itself, but a job.ts looks for the package from its own folder.
    if (missing && /['"]cheapest-that-passes['"]/.test(message))
      throw new SetupError(
        `${name} imports cheapest-that-passes, which is not installed here. Run: npm install --save-dev ../cheapest-that-passes (or wherever your clone of it is)`,
      );
    if (/outside a module|Unexpected token 'export'/.test(message))
      throw new SetupError(
        `${name} is read as an old kind of JavaScript, because of "type" in package.json. Run: npm pkg set type=module`,
      );
    if (missing) throw new SetupError(`${name} can't be loaded: ${message.split('\n')[0]}`);
    // Up to its first "at", the stack shows the line that is wrong.
    if (error instanceof SyntaxError)
      throw new SetupError(`${name} can't be loaded. ${error.stack!.split(/\n\s+at /)[0]}`);
    throw error;
  }
}

/** A job can come from a stranger, and what is in the cases is sent. So it can't name just any file. */
function casesFile(folder: string, name: string): string {
  const file = resolve(folder, name);
  if (!existsSync(file)) return file; // Reading it says so.
  const way = relative(realpathSync(folder), realpathSync(file));
  need(
    !isAbsolute(way) && way.split(sep)[0] !== '..',
    `"cases" should name a file inside the folder of the job, and not ${name}. Put the cases beside the job`,
  );
  return file;
}

/** Checks a job and fills it in. Free. `folder` is where a cases file is looked for. */
export function ready(job: Job, folder = '.'): ReadyJob {
  if (!isObject(job)) throw new SetupError('A job is an object: { instructions, cases, models }');
  onlyKnown(job, SETTINGS, 'the job');
  need(isText(job.instructions), '"instructions" should be the text for the model');
  need(
    Array.isArray(job.models) && job.models.length,
    '"models" should list at least one model, such as "openai:gpt-6-luna". Or put a key in .env and run init again: it fills in an empty list',
  );
  const list =
    typeof job.cases === 'string'
      ? (readJson(casesFile(folder, job.cases), job.cases) as unknown)
      : job.cases;
  need(
    Array.isArray(list) && list.length,
    '"cases" should be a list of cases, or a file that holds one',
  );
  const { pass, repeat, maxTokens } = { ...DEFAULTS, ...given(job) };
  need(
    typeof pass === 'number' && pass > 0 && pass <= 1,
    `"pass" should be a share from 0 to 1, such as 0.9 for 9 of 10 cases. It is ${show(pass)}`,
  );
  need(isCount(repeat), `"repeat" should be a whole number from 1. It is ${show(repeat)}`);
  need(isCount(maxTokens), `"maxTokens" should be a whole number from 1. It is ${show(maxTokens)}`);
  need(job.schema === undefined || isObject(job.schema), '"schema" should be a JSON Schema object');
  need(
    job.providers === undefined || isObject(job.providers),
    '"providers" should be an object: { "acme": { "url": "https://…", "key": "ACME_API_KEY" } }',
  );
  const fixes = job.fixes ?? [];
  need(
    Array.isArray(fixes) && fixes.every((f) => isText(f?.name) && typeof f.apply === 'function'),
    '"fixes" should be a list of { name, apply(answer, input) }',
  );

  const cases = list as Case[];
  cases.forEach(checkCase);
  const text = !job.schema && cases.every((c) => isSingle(c.expect));
  if (!text && !job.schema) cases.forEach(needsObject);
  const rules = checkRules(job, cases, text);
  const readyCases = cases.map((c, i) => readyCase(c, i, rules));
  sameName(readyCases.map((c) => c.id)).forEach((id) => {
    throw new SetupError(`Two cases are called "${id}". Give each its own "id"`);
  });
  const first = new Map<string, ReadyCase>();
  for (const c of readyCases) {
    const same = first.get(c.text) ?? c;
    first.set(c.text, same);
    if (same.unseen !== c.unseen) {
      const [unseen, seen] = c.unseen ? [c, same] : [same, c];
      throw new SetupError(
        `Case "${unseen.id}" is marked unseen, but it has the same input as "${seen.id}". Give it an input of its own, or take it out`,
      );
    }
    need(
      show(same.expect) === show(c.expect),
      `Cases "${same.id}" and "${c.id}" have the same input, but expect different answers. Make them one case. If both answers are right, write { "$oneOf": [ … ] }`,
    );
  }
  const models = job.models.map((m) => readyModel(m, job.providers));
  sameName(models.map((m) => m.name)).forEach((name) => {
    throw new SetupError(`"models" has ${name} twice with the same settings`);
  });
  return {
    ...rules,
    instructions: job.instructions,
    want: text ? 'text' : 'json',
    ...(job.schema && { schema: job.schema }),
    cases: readyCases,
    models,
    pass,
    repeat,
    maxTokens,
    fixes,
  };
}

const RULES = ['exact', 'ignore', 'filled', 'loose', 'time'];
const THINKING = ['off', 'low', 'medium', 'high'];
const SETTINGS = [
  ...['instructions', 'cases', 'models', 'providers', 'schema', 'grade', 'must', 'closed'],
  ...['pass', 'repeat', 'maxTokens', 'fixes', '$schema'],
];
const CASE_SETTINGS = ['input', 'expect', 'id', 'wrong', 'unseen'];
const MODEL_SETTINGS = ['model', 'thinking', 'settings', 'price'];

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const isCount = (v: unknown) => Number.isInteger(v) && (v as number) >= 1;
const show = (v: unknown) => JSON.stringify(v) ?? String(v);
const sameName = (names: string[]) => names.filter((n, i) => names.indexOf(n) !== i);

function need(good: unknown, otherwise: string): asserts good {
  if (!good) throw new SetupError(otherwise);
}

/** Without the settings that are written as undefined. */
const given = (job: Job): Partial<Job> =>
  Object.fromEntries(Object.entries(job).filter(([, v]) => v !== undefined));

/** Names a setting that isn't there. `help` is for one that isn't a misspelt one either. */
export function onlyKnown(
  thing: object,
  names: string[],
  where: string,
  help: (name: string, value: unknown) => string = () => '',
): void {
  for (const [name, value] of Object.entries(thing))
    if (!names.includes(name))
      throw new SetupError(
        `"${name}" is not a setting of ${where}.${didYouMean(name, names) || help(name, value)} There are: ${names.filter((n) => n !== '$schema').join(', ')}`,
      );
}

function checkCase(c: Case, i: number): void {
  need(isObject(c), `Case ${i + 1} should be an object with "input" and "expect"`);
  const where = `case ${isText(c.id) ? `"${c.id}"` : i + 1}`;
  onlyKnown(c, CASE_SETTINGS, where);
  need(
    c.input !== undefined && c.expect !== undefined,
    `C${where.slice(1)} needs "input" and "expect"`,
  );
  need(c.id === undefined || isText(c.id), `"id" of case ${i + 1} should be text`);
  need(
    c.wrong === undefined || Array.isArray(c.wrong),
    `"wrong" of ${where} should be a list of answers: [${show(c.wrong)}]`,
  );
  need(
    c.unseen === undefined || typeof c.unseen === 'boolean',
    `"unseen" of ${where} should be true or false`,
  );
}

/** Whether an expectation is one value, such as a label or a number, also as a $ rule. */
function isSingle(expect: Json): boolean {
  if (typeof expect !== 'object' || expect === null) return true;
  const { $oneOf, $not, $has, $new, $near } = operatorsOf(expect) ?? {};
  return (
    (Array.isArray($oneOf) && $oneOf.every(isSingle)) ||
    ($not !== undefined && isSingle($not)) ||
    [$has, $new, $near].some((rule) => rule !== undefined)
  );
}

/** Many companies have a switch for JSON that only gives an object, so a list would never come. */
function needsObject({ expect, id }: Case, i: number): void {
  const { $includes, $ordered } = operatorsOf(expect) ?? {};
  const isList = Array.isArray(expect) || $includes !== undefined || $ordered !== undefined;
  need(
    !isList && !isSingle(expect),
    `Case "${id ?? i + 1}" expects ${isList ? 'a list' : show(expect)}, and an answer in JSON has to be an object. Put it in one, such as { "${isList ? 'items": [ … ]' : 'answer": …'} }, and say so in "instructions"`,
  );
}

/** Checks the three settings that name fields, against the fields the cases write. */
function checkRules(job: Job, cases: Case[], text: boolean): Rules {
  const { grade = {}, must = [], closed = [] } = job;
  need(isObject(grade), '"grade" should name fields and their rules: { "title": "ignore" }');
  const names = { grade: Object.keys(grade), must, closed };
  for (const key of ['must', 'closed'] as const)
    need(
      Array.isArray(names[key]) && names[key].every((n) => typeof n === 'string'),
      `"${key}" should be a list of fields: ["action"]`,
    );
  for (const [name, rule] of Object.entries(grade))
    need(
      typeof rule === 'function' || RULES.includes(rule as string),
      `The rule for "${name}" is ${show(rule)}.${typeof rule === 'string' ? didYouMean(rule, RULES) : ''} It should be one of ${RULES.join(', ')}, or in job.ts a function`,
    );
  // One label or number needs no JSON, and its capitals and full stop rarely matter.
  const rules: Rules = { grade: text ? { '*': 'loose', ...grade } : grade, must, closed };

  const fields = cases.flatMap((c, i) => {
    try {
      return fieldsOf(c.expect, rules);
    } catch (error) {
      if (!(error instanceof SetupError)) throw error;
      throw new SetupError(`Case "${c.id ?? i + 1}": ${error.message}`);
    }
  });
  const known = [...new Set(fields.map((f) => f.name))].filter(Boolean);
  const inSchema = job.schema ? schemaFields(job.schema) : [];
  for (const [key, list] of Object.entries(names))
    for (const name of list) {
      if (name === '*' || known.includes(name)) continue;
      if (key === 'grade' && grade[name] === 'ignore' && inSchema.includes(name)) continue;
      const real = inSchema.includes(name);
      throw new SetupError(
        `"${name}" under "${key}" is in no case's "expect"${real ? ', so nothing would be checked there. Write it in the cases where it counts' : `.${didYouMean(name, known)} ${known.length ? `Your cases have: ${known.join(', ')}` : 'Your cases expect a single value, so the only name is "*"'}`}`,
      );
    }
  for (const name of must)
    need(
      isGraded(name, fields, rules),
      `"${name}" is under "must", but "grade" ignores it. Take it out of one of them`,
    );
  for (const name of closed) {
    need(
      fields.some((f) => covers(name, f.name) && (f.how === 'object' || f.part)),
      `"${name}" is under "closed", but it is not an object that is checked field by field`,
    );
  }
  return rules;
}

function readyCase(c: Case, i: number, rules: Rules): ReadyCase {
  const id = c.id ?? String(i + 1);
  // Finds grading that leaves nothing before any answer is paid for.
  if (!grade(c.expect, undefined, rules, c.input).length)
    throw new SetupError(
      `Nothing in case "${id}" is graded: "grade" ignores all that its "expect" says`,
    );
  // The answer you want is a good test of your own rules, unless a $ rule stands in for a part.
  const broken = grade(c.expect, c.expect, rules, c.input).find(
    ({ why, expected }) =>
      why === NO_VERDICT || (why?.startsWith(RULE_STOPPED) && !show(expected).includes('{"$')),
  );
  if (broken) throw new SetupError(`${broken.at || 'The answer'} in case "${id}": ${broken.why}`);
  const wrong = c.wrong ?? [];
  for (const answer of wrong)
    if (fits(c.expect, answer, rules, c.input))
      throw new SetupError(
        `Case "${id}": this answer should be wrong, but it passes: ${show(answer)}. ${stricter(c, answer, rules)}`,
      );
  return {
    id,
    input: c.input,
    text: inputText(c.input),
    expect: c.expect,
    wrong,
    unseen: c.unseen ?? false,
  };
}

/** What to change so that a wrong answer is caught. */
function stricter(c: Case, answer: Json, rules: Rules): string {
  const caught = (more: Partial<Rules>) =>
    grade(c.expect, answer, { ...rules, ...more }, c.input).find((x) => !x.ok);
  const added = caught({ closed: ['*'] });
  if (added) {
    const parent = added.field.includes('.') ? added.field.replace(/\.[^.]*$/, '') : '*';
    return `It has ${added.at}, which you did not write. Add "closed": ["${parent}"] to allow nothing extra`;
  }
  const looser = caught({ grade: { ...rules.grade, '*': 'loose' } });
  if (looser)
    return `Only the writing differs. Add "${looser.field || '*'}": "loose" under "grade" to look past that`;
  return 'Write more in "expect", or give the field a stricter rule';
}

/** A model entry, ready to ask. `ask()` uses it too, so both send the same request. */
export function readyModel(
  entry: string | ModelEntry,
  providers?: Record<string, ProviderLike>,
): ReadyModel {
  const given: ModelEntry = typeof entry === 'string' ? { model: entry } : entry;
  checkModel(given);
  const { model, thinking, settings, price } = given;
  const { company, id, provider } = findProvider(model, providers);
  const own = typeof provider === 'function' || isHere(provider.url);
  // Another program on this computer may pass the question on to a company that charges.
  const listed = company === 'ollama' ? { input: 0, output: 0 } : priceOf(company, id);
  const cost = price ?? (changesPrice(settings ?? {}) ? undefined : listed);
  const extra = [
    ...(thinking ? [`thinking ${thinking}`] : []),
    ...(settings && Object.keys(settings).length ? [JSON.stringify(settings)] : []),
  ];
  return {
    name: extra.length ? `${model} (${extra.join(', ')})` : model,
    company,
    id,
    provider,
    ...(thinking && { thinking }),
    settings: settings ?? {},
    ...(cost && { price: cost }),
    own,
  };
}

function checkModel(entry: ModelEntry): void {
  need(
    isObject(entry) && isText(entry.model),
    `A model should be "company:model", or { "model": "company:model" }. It is ${show(entry)}`,
  );
  const { model, thinking, settings, price } = entry;
  onlyKnown(
    entry,
    MODEL_SETTINGS,
    `the model ${model}`,
    (name, value) => ` The company's own words go in "settings": { "${name}": ${show(value)} }.`,
  );
  need(
    thinking === undefined || THINKING.includes(thinking),
    `"thinking" of ${model} should be one of ${THINKING.join(', ')}. It is ${show(thinking)}`,
  );
  need(settings === undefined || isObject(settings), `"settings" of ${model} should be an object`);
  const isCost = (p: unknown) =>
    isObject(p) && [p['input'], p['output']].every((n) => Number.isFinite(n) && (n as number) >= 0);
  need(
    price === undefined ||
      (isCost(price) && (!price.over || (isCost(price.over) && isCount(price.over.tokens)))),
    `"price" of ${model} should be dollars per million tokens: { "input": 1, "output": 5 }`,
  );
}
