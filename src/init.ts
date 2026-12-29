/** Writes a first job file. */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { COMPANIES } from './companies.ts';
import { readEnv } from './env.ts';
import type { Env, Job } from './types.ts';

/** For each company a cheap model and a stronger one, to compare. All are in the price list. */
export const STARTERS: Record<string, string[]> = {
  openai: ['gpt-6-luna', 'gpt-6.1-terra'],
  anthropic: ['claude-haiku-5-5', 'claude-sonnet-5-6'],
  google: ['gemini-3.5-flash-lite', 'gemini-3.8-flash'],
  xai: ['grok-4.3', 'grok-4.7'],
  mistral: ['mistral-5-nano', 'mistral-large-4'],
  deepseek: ['deepseek-flash', 'deepseek-v4-pro'],
  groq: ['openai/gpt-oss-20b', 'openai/gpt-oss-120b'],
  openrouter: ['deepseek/deepseek-v4-flash', 'google/gemini-4-hydrogen'],
};

const EXAMPLE: Omit<Job, 'models'> = {
  instructions:
    'Sort a customer email. Answer with JSON: {"team": "billing", "tech" or "sales", "urgent": true or false, "summary": a few words}. "urgent" is true only when the customer needs help today.',
  cases: [
    {
      input: 'I was charged twice, please fix this today!',
      expect: { team: 'billing', urgent: true, summary: 'Charged twice' },
    },
    {
      input: 'Do you have a plan for schools?',
      expect: { team: 'sales', urgent: false, summary: 'Asks about a school plan' },
    },
  ],
  grade: { summary: 'filled' },
};

/** The text of a file, or undefined when it isn't UTF-8: writing it back would damage it. */
function readText(file: string): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(file));
  } catch {
    return undefined;
  }
}

/**
 * The job with its models filled in, or undefined unless "models" is an empty list. Only that list
 * is changed, and not one with the same name further in, such as in an expected answer.
 */
function fillIn(job: string, models: string[]): string | undefined {
  try {
    const wanted = JSON.stringify({ ...JSON.parse(job), models });
    const listed = `"models": ${JSON.stringify(models, null, 2).replace(/\n/g, '\n  ')}`;
    return [...job.matchAll(/"models"\s*:\s*\[\s*\]/g)]
      .map(({ index, 0: old }) => job.slice(0, index) + listed + job.slice(index + old.length))
      .find((filled) => JSON.stringify(JSON.parse(filled)) === wanted);
  } catch {
    return undefined; // Not proper JSON yet.
  }
}

/**
 * Writes job.json with two example cases and two starter models for each key it finds, and adds the
 * answers file and .env to .gitignore. Never overwrites a job. Returns what to tell the person.
 */
export function init(folder: string, env: Env): string {
  const companies = Object.entries(COMPANIES).flatMap(([name, { title, provider, keyPage }]) =>
    provider.key ? [{ name, title, key: provider.key, page: keyPage ?? '' }] : [],
  );
  const keys = readEnv(
    folder,
    companies.map((c) => c.key),
    env,
  );
  const ours = companies.filter((c) => keys[c.key]);
  const models = ours.flatMap((c) => (STARTERS[c.name] ?? []).map((id) => `${c.name}:${id}`));

  const ignored = ignore(folder, ['*.answers.jsonl', '.env']);
  const file = join(folder, 'job.json');
  const isNew = !existsSync(file);
  const filled = isNew || !models.length ? undefined : fillIn(readText(file) ?? '', models);
  if (isNew) {
    const { instructions, ...rest } = EXAMPLE;
    const text = JSON.stringify({ instructions, models, ...rest }, null, 2);
    writeFileSync(file, `${text}\n`, { flag: 'wx' });
  } else if (filled) writeFileSync(file, filled);

  const said = [
    isNew
      ? 'Wrote job.json, with two example cases.'
      : filled
        ? 'Filled in the models in job.json. The rest is as you left it.'
        : 'job.json is already here, so it was left as it is.',
    ...ignored,
  ];
  if (!ours.length) return [...said, '', noKey(companies)].join('\n');

  said.push(`Found ${ours.map((c) => c.key).join(', ')}.`);
  if (isNew || filled)
    said.push('', "It will compare these. Take out any you don't want:", ...models.map(item));
  said.push(
    '',
    'Next:',
    '1. In job.json, put your own words in "instructions" and your own examples in "cases".',
    '2. Run: npx cheapest-that-passes job.json',
    '   It first shows, for free, what it would send and the most that can cost. Then it asks.',
  );
  return said.join('\n');
}

const item = (text: string) => `- ${text}`;

const noKey = (companies: { name: string; title: string; key: string; page: string }[]) =>
  [
    'No AI key was found, so "models" is empty. You need one key from any of these:',
    ...companies.map((c) => `- ${c.title}: ${c.key}\n  ${c.page}`),
    '',
    'Next:',
    '1. Put the key in a file called .env in this folder, on a line such as',
    `   ${companies[0]!.key}=your-key`,
    '2. Run npx cheapest-that-passes init again. It fills in the models and leaves the rest alone.',
    '',
    'No key is needed for a model on your own computer: with Ollama, write "ollama:" and its name.',
  ].join('\n');

/** Adds the lines that aren't there yet to the end, in the file's own style. Says what it did. */
function ignore(folder: string, lines: string[]): string[] {
  const file = join(folder, '.gitignore');
  const old = existsSync(file) ? readText(file) : '';
  if (old === undefined)
    return [`.gitignore can't be read as UTF-8. Add these lines yourself: ${lines.join(' and ')}`];
  const there = old.split(/\r?\n/).map((l) => l.trim());
  const add = lines.filter((l) => !there.includes(l));
  const end = old.includes('\r\n') ? '\r\n' : '\n';
  const gap = old && !old.endsWith('\n') ? end : '';
  if (!add.length) return [];
  appendFileSync(file, gap + add.map((l) => l + end).join(''));
  return [`Added ${add.join(' and ')} to .gitignore, so that git leaves them out.`];
}
