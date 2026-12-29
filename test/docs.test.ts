/** Reads every example out of the pages and checks it, so that they can't say what isn't true. */
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { withPrices } from '../scripts/company-prices.ts';
import { readAnswer } from '../src/answer.ts';
import { COMPANIES } from '../src/companies.ts';
import { fits } from '../src/grade.ts';
import { STARTERS } from '../src/init.ts';
import { load, ready, readyModel } from '../src/job.ts';
import { priceOf } from '../src/prices.ts';
import { build } from '../src/send.ts';
import type { Job, JsonObject, Question, ReadyJob, Thinking } from '../src/types.ts';
import { runFile, runProgram } from './helpers.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const PAGES = ['README.md', ...readdirSync(join(root, 'docs')).map((f) => `docs/${f}`)];
const read = (page: string) => readFileSync(join(root, page), 'utf8');

interface Block {
  page: string;
  /** "json", "ts", "sh" or "text". */
  kind: string;
  /** What stands behind it: a file's name, or what it is part of. */
  name: string;
  text: string;
  /** What follows, up to the next example. */
  after: string;
}
const blocks: Block[] = PAGES.flatMap((page) => {
  const found = [...read(page).matchAll(/^```(\w+) ?(.*)\n([^]*?)^```\n([^]*?)(?=^```|(?![^]))/gm)];
  return found.map(([, kind, name, text, after]) => ({
    page,
    kind: kind!,
    name: name!,
    text: text!,
    after: after!,
  }));
});
const some = (kind: string, name = /./) =>
  blocks.filter((b) => b.kind === kind && name.test(b.name));
const where = (b: Block) => `${b.page}, ${b.kind} ${b.name}:\n${b.text}`;

/** The rows of a table, without its head. */
const rowsOf = (table: string) =>
  table
    .split('\n')
    .slice(2)
    .map((row) =>
      row
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );

/** The table "Answer | Right?" under an example: what a model says, and whether that is right. */
function answersUnder({ after }: Block) {
  const [table, number = '1'] =
    /^\| Answer(?: to case (\d+))? +\| Right\? .*\n(?:\|.*\n?)+/m.exec(after) ?? [];
  return rowsOf(table?.trim() ?? '').map(([answer, right]) => ({
    case: Number(number) - 1,
    said: /^`(.*)`$/.exec(answer!)![1]!,
    right: /^(yes|no)\b/.exec(right!)![1] === 'yes',
  }));
}

/** Grades each answer in the table, from the words of a model on. Returns how many there were. */
function checkAnswers(block: Block, job: ReadyJob): number {
  const answers = answersUnder(block);
  for (const { said, right, case: i } of answers) {
    const answer = readAnswer({ text: said, ending: 'done' }, job.want);
    assert.ok('json' in answer, `${said} is no answer`);
    const { expect, input } = job.cases[i]!;
    assert.equal(fits(expect, answer.json, job, input), right, `${said}\n${where(block)}`);
  }
  if (answers.length) assert.equal(new Set(answers.map((a) => a.right)).size, 2, where(block));
  return answers.length;
}

const folder = mkdtempSync(join(tmpdir(), 'docs-'));
/** A page's files stand together, so that one can use another. */
const pageFolder = (page: string, copy: string) =>
  join(folder, copy, page.replace('docs/', '').replace('.md', ''));
const src = (file: string) => pathToFileURL(join(root, 'src', file)).href;
for (const b of blocks.filter((b) => /\.(ts|json)$/.test(b.name))) {
  // One copy as it is written, for the types. In the other the package is found without an install.
  const runs = b.text
    .replaceAll("'cheapest-that-passes/test'", `'${src('testing.ts')}'`)
    .replaceAll("'cheapest-that-passes'", `'${src('index.ts')}'`);
  for (const [copy, text] of Object.entries({ types: b.text, runs })) {
    const file = join(pageFolder(b.page, copy), b.name);
    mkdirSync(dirname(file), { recursive: true });
    assert.ok(!existsSync(file), `${b.page} has two examples called ${b.name}`);
    writeFileSync(file, text);
  }
}
const fileOf = (b: Block) => join(pageFolder(b.page, 'runs'), b.name);
const isJob = (b: Block) => b.kind === 'json' || b.text.includes('export default defineJob');

test('every example says what it is, so that none is left unchecked', () => {
  for (const b of blocks) {
    const known = {
      json: /^(part|[\w-]+\.json)$/,
      ts: /^[\w.-]+\.ts$/,
      sh: /^$/,
      text: /^(demo|preview|\.env)$/,
    }[b.kind];
    assert.ok(known?.test(b.name), where(b));
  }
  for (const page of PAGES)
    assert.equal(
      read(page).match(/^\s*```/gm)?.length ?? 0,
      blocks.filter((b) => b.page === page).length * 2,
      page,
    );
});

test('every part of a job is accepted, and its answers are right or wrong as the page says', () => {
  const rest: Job = {
    instructions: 'x',
    models: ['openai:gpt-6-luna'],
    cases: [{ input: 'x', expect: { a: 1 } }],
  };
  for (const b of some('json', /^part$/)) {
    const part = JSON.parse(b.text) as Partial<Job>;
    let job: ReadyJob;
    try {
      job = ready({ ...rest, ...part });
    } catch (error) {
      throw new Error(`${(error as Error).message}\n${where(b)}`);
    }
    assert.equal(checkAnswers(b, job) > 0, 'cases' in part, `needs answers: ${where(b)}`);
  }
});

test('every whole job runs up to its question, and its answers are right or wrong as it says', async () => {
  const jobs = [...some('json', /\.json$/), ...some('ts').filter(isJob)];
  assert.ok(jobs.length >= 9);
  for (const b of jobs) {
    checkAnswers(b, await load(fileOf(b)));
    const cwd = dirname(fileOf(b));
    const { out } = await runFile(join(root, 'src/cli.ts'), [b.name], cwd);
    // A job.ts has a line before it.
    assert.match(out, b.kind === 'ts' ? /^What is checked$/m : /^What is checked\n/, where(b));
    assert.match(out, /Keys that are missing/, where(b));
  }
  for (const b of some('json', /\.json$/)) assert.ok(answersUnder(b).length, where(b));
});

test('the README shows the preview as it is', async () => {
  const cwd = pageFolder('README.md', 'runs');
  const env = { OPENAI_API_KEY: 'made-up-secret' };
  const { out } = await runFile(join(root, 'src/cli.ts'), ['job.json'], cwd, env);
  const [shown] = some('text', /^preview$/);
  assert.ok(out.includes(shown!.text), out);
  assert.match(out, /Nothing was sent/);
});

test('every TypeScript example has right types', async () => {
  const options = {
    strict: true,
    noEmit: true,
    noImplicitOverride: true,
    allowImportingTsExtensions: true,
    resolveJsonModule: true,
    module: 'nodenext',
    target: 'es2022',
    types: ['node'],
    typeRoots: [join(root, 'node_modules/@types')],
    paths: {
      'cheapest-that-passes': [join(root, 'src/index.ts')],
      'cheapest-that-passes/test': [join(root, 'src/testing.ts')],
    },
  };
  // Without this the examples would be CommonJS, which can't wait at the top.
  writeFileSync(join(folder, 'types/package.json'), '{ "type": "module" }');
  const config = join(folder, 'types/tsconfig.json');
  writeFileSync(config, JSON.stringify({ compilerOptions: options, include: ['**/*.ts'] }));
  const tsc = join(root, 'node_modules/typescript/bin/tsc');
  const { out, code } = await runProgram('node', [tsc, '-p', config], folder);
  assert.equal(code, 0, out);
});

test('every other TypeScript example runs', async () => {
  // Stands in for every service: OpenAI's format and that of the made-up Acme.
  const reply = {
    choices: [{ message: { content: '{"team":"tech"}' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 40, completion_tokens: 9 },
  };
  const printed: Record<string, RegExp> = {
    'use.ts': /^tech 0\.0000/,
    'use-label.ts': /tech/,
    'nightly.ts': /openai:gpt-6-luna 1 of 3 no\nCheapest: none Spent: 0\.0000255\n$/,
    'acme.test.ts': /^Acme works with these replies\n$/,
  };
  const programs = some('ts').filter((b) => !isJob(b) && !b.text.includes('export '));
  assert.deepEqual(programs.map((b) => b.name).sort(), Object.keys(printed).sort());
  for (const b of programs) {
    const start = join(dirname(fileOf(b)), `start-${b.name}`);
    writeFileSync(
      start,
      `globalThis.fetch = async () => new Response(${JSON.stringify(JSON.stringify(reply))});
await import('./${b.name}');`,
    );
    const env = { OPENAI_API_KEY: 'made-up-secret' };
    const { out, code } = await runFile(start, [], dirname(start), env);
    assert.equal(code, 0, `${out}\n${where(b)}`);
    assert.match(out, printed[b.name]!);
  }
});

test('the classes built on another one send what the page says', async () => {
  const get = async (page: string, file: string) =>
    import(pathToFileURL(join(pageFolder(page, 'runs'), file)).href);
  const { AcmeMore } = await get('docs/add-a-model.md', 'acme-more.ts');
  const { Azure } = await get('docs/add-a-model.md', 'azure.ts');
  const q: Question = {
    model: 'big',
    instructions: 'i',
    input: 'x',
    want: 'json',
    maxTokens: 77,
  };
  const more = new AcmeMore();
  const sent = build(more, { ...q, thinking: 'high', schema: { type: 'object' } });
  assert.match(sent.body, /"answer_schema":\{"type":"object"\},"think":true/);
  assert.throws(() => build(more, { ...q, thinking: 'low' }), /Acme only has "thinking"/);
  assert.throws(() => more.read({ stop: 'crashed' }), /broke off half-way/);
  assert.deepEqual(more.headers('k'), { 'x-acme-key': 'k' });
  const azure = new Azure();
  assert.deepEqual(azure.headers('k'), { 'api-key': 'k' });
  const { url, body } = build(azure, q);
  assert.equal(url, 'https://my-name.openai.azure.com/openai/v1/chat/completions');
  assert.match(body, /"max_completion_tokens":77/);
});

test('every command on the pages exists', async () => {
  const { scripts } = JSON.parse(read('package.json'));
  const { tasks } = JSON.parse(read('deno.json'));
  const { out: help } = await runFile(join(root, 'src/cli.ts'), ['--help'], root);
  const names = new Set(blocks.map((b) => b.name));
  const ours = (words: string[]) =>
    words.every((w, i) =>
      w.startsWith('--')
        ? help.includes(`  ${w} `)
        : i === 0
          ? ['init', 'models'].includes(w) || names.has(w)
          : words[0] === 'models' || /^[\d.]+$/.test(w),
    );
  const isReal = (line: string): boolean => {
    const [program, first = '', ...rest] = line.split(' ');
    if (program === 'npx') return first === 'cheapest-that-passes' && ours(rest);
    if (program === 'npm')
      return first === 'run'
        ? rest[0]! in scripts
        : first === 'test' ||
            /^npm (install( (--save-dev )?\.\.\/cheapest-that-passes)?|pkg set type=module|init -y)$/.test(
              line,
            );
    if (program === 'deno') return first === 'task' && rest[0]! in tasks;
    if (first === '--env-file=.env') return !rest.length || isReal(`node ${rest.join(' ')}`);
    if (program === 'node')
      return first === 'src/cli.ts' ? existsSync(join(root, rest[0]!)) : names.has(first);
    return /^(git clone https:\/\/github\.com\/aimenAlt\/cheapest-that-passes && cd cheapest-that-passes|mkdir \.\.\/my-job && cd \.\.\/my-job|ollama (pull [\w.]+|serve))$/.test(
      line,
    );
  };
  for (const b of some('sh', /^$/))
    for (const line of b.text.trim().split('\n')) assert.ok(isReal(line), `${b.page}: ${line}`);
  // Also those inside a sentence.
  for (const page of PAGES) {
    for (const [, line] of read(page).matchAll(/`((?:np[mx]|node|deno|ollama) [^`]+)`/g))
      assert.ok(isReal(line!), `${page}: ${line}`);
    for (const [, option] of read(page).matchAll(/`(--[\w-]+)[^`]*`/g))
      assert.ok(help.includes(`  ${option} `), `${page}: ${option}`);
    for (const [, model] of read(page).matchAll(/`(\{ "model": [^`]+)`/g))
      readyModel(JSON.parse(model!));
  }
});

test('every link leads somewhere', () => {
  const slug = (title: string) =>
    title
      .toLowerCase()
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replaceAll(' ', '-');
  const anchors = (page: string) =>
    [
      ...read(page)
        .replace(/^```[^]*?^```/gm, '')
        .matchAll(/^#+ (.*)$/gm),
    ].map((m) => slug(m[1]!));
  for (const page of PAGES) {
    const titles = anchors(page);
    assert.equal(new Set(titles).size, titles.length, `${page} has a title twice`);
    for (const [, link] of read(page).matchAll(/\]\(([^)]+)\)/g)) {
      if (link!.startsWith('https://')) continue;
      const [file, anchor] = link!.split('#') as [string, string?];
      const to = file ? resolve(root, dirname(page), file) : join(root, page);
      assert.ok(existsSync(to), `${page}: ${link}`);
      if (anchor) assert.ok(anchors(to.slice(root.length)).includes(anchor), `${page}: ${link}`);
    }
  }
});

test('the page about settings has every setting of a job', () => {
  let settings = '';
  try {
    ready({ nope: 1 } as unknown as Job);
  } catch (error) {
    settings = /There are: (.*)/.exec((error as Error).message)![1]!;
  }
  const [, table] = /## Every setting of a job\n\n((?:\|.*\n)+)/.exec(read('docs/settings.md'))!;
  const shown = rowsOf(table!.trim()).map(([name]) => name!.replaceAll('`', ''));
  assert.deepEqual(shown.sort(), settings.split(', ').sort());
});

const COMPANY_PAGE = read('docs/companies.md');

test('the page about companies has the keys, pages and prices the tool uses', () => {
  assert.equal(withPrices(COMPANY_PAGE), COMPANY_PAGE, 'run: node scripts/company-prices.ts');
  for (const [name, { provider, keyPage }] of Object.entries(COMPANIES)) {
    const part = COMPANY_PAGE.split(/^## /m).find((p) =>
      p.split('\n')[0]!.toLowerCase().includes(name),
    );
    assert.ok(part, name);
    if (!provider.key) continue;
    assert.ok(part.includes(`Key: \`${provider.key}\``), name);
    assert.ok(part.includes(`<${keyPage}>`), name);
    for (const model of STARTERS[name]!) assert.ok(part.includes(`\`${name}:${model}\``), model);
  }
});

test('the page about companies says how each setting is sent', () => {
  const [table] = /^\| Company [^]*?(?=\n\n)/m.exec(COMPANY_PAGE)!;
  const rows = rowsOf(table);
  assert.deepEqual(
    rows.map(([company]) => company),
    Object.keys(COMPANIES).map((name) => `\`${name}:\``),
  );
  const schema: JsonObject = { type: 'object', properties: { a: { type: 'string' } } };
  for (const [company, levels, thinking, maxTokens, schemaName] of rows) {
    const name = company!.replaceAll(/[`:]/g, '');
    const provider = COMPANIES[name]!.provider;
    const q: Question = {
      model: STARTERS[name]?.[0] ?? 'any',
      instructions: 'i',
      input: 'x',
      want: 'json',
      maxTokens: 98765,
    };
    const works = (['off', 'low', 'medium', 'high'] as Thinking[]).filter((level) => {
      try {
        return build(provider, { ...q, thinking: level });
      } catch {
        return false;
      }
    });
    assert.equal(levels, works.join(', '), name);
    const thinks = build(provider, { ...q, thinking: 'low' }).body;
    for (const [, word] of thinking!.matchAll(/`(\w+)`/g))
      assert.ok(thinks.includes(`"${word}":`) && !build(provider, q).body.includes(word!), name);
    assert.ok(thinks.includes(`${maxTokens!.replaceAll('`', '"')}:98765`), name);
    const built = build(provider, { ...q, schema });
    if (schemaName === 'words') assert.equal(built.schema, 'in the words');
    else {
      assert.equal(built.schema, 'sent');
      assert.ok(built.body.includes(`${schemaName!.replaceAll('`', '"')}:{`), name);
    }
  }
});

test('every model on the pages has a known price, but for the made-up ones', () => {
  const madeUp = ['groq:a-new-model', 'openai:brand-new'];
  const names = Object.keys(COMPANIES).filter((c) => c !== 'ollama');
  const model = new RegExp(`\\b(${names.join('|')}):([\\w./-]*\\w)`, 'g');
  for (const page of PAGES)
    for (const [whole, company, id] of read(page).matchAll(model))
      assert.ok(madeUp.includes(whole) || priceOf(company!, id!), `${page}: ${whole}`);
});

test('no long dashes', () => {
  for (const page of PAGES) assert.doesNotMatch(read(page), /[—–]/, page);
});
