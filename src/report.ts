/** Writes scores in words and tables. Nothing is printed here. */
import { basename } from 'node:path';

import { COMPANIES } from './companies.ts';
import { RULE_STOPPED } from './grade.ts';
import { priceOf } from './prices.ts';
import { cheapest as best, different, passes, shownCost, tiedWith, tooFew } from './score.ts';
import { table } from './table.ts';
import type {
  Check,
  FixReport,
  Json,
  NoAnswer,
  ReadyJob,
  Result,
  RunResult,
  Scored,
  Tally,
  Verdict,
} from './types.ts';

const percent = (t: Tally) => (t.of ? `${Math.floor((t.right / t.of) * 1000) / 10}%` : '-');
const money = (per1000: number | undefined) =>
  per1000 === undefined ? 'unknown' : `$${shownCost(per1000)}`;
const short = (text: string, most: number) =>
  text.length > most ? `${text.slice(0, most - 1)}…` : text;
const show = (v: Json) => short(JSON.stringify(v), 200);
const isCode = (r: Result) => typeof r.answer.call.model.provider === 'function';

const VERDICTS: Record<Verdict, string> = {
  clear: 'yes, clearly',
  'maybe luck': 'yes, but it could be luck',
  no: 'no',
  'not finished': 'not finished',
};
const NONE: Record<NoAnswer, string> = {
  cutOff: 'the answer was cut off before its end',
  refused: 'the model refused to answer',
  notJson: 'the answer is not JSON',
  failed: 'the company sent no usable answer',
};

/** Rounded outwards, so that it never looks surer than it is. */
const rangeOf = ([low, high]: Scored['range']) =>
  `${Math.floor(low * 100)} to ${Math.ceil(high * 100 - 1e-9)}%`;

/** One line for each model. `width` is the screen's, in letters. */
export function rows(scored: Scored[], width?: number): string {
  const unseen = scored.some((s) => s.unseen);
  // Your own function answers at once, so its time says nothing.
  const timed = scored.some((s) => s.results.some((r) => !isCode(r)));
  const winner = best(scored);
  const tied = tiedWith(winner, scored);
  const tie = (s: Scored) => (tied.length && (s === winner || tied.includes(s)) ? ' (tie)' : '');
  return table(
    [
      [
        'Model',
        'Cases right',
        'Likely',
        ...(unseen ? ['Unseen'] : []),
        'Cost per 1,000',
        ...(timed ? ['Time'] : []),
        'Passes',
      ],
      ...scored.map((s) => [
        s.model,
        s.cases ? `${s.right} of ${s.cases}` : '-',
        s.cases ? rangeOf(s.range) : '-',
        ...(unseen ? [s.unseen ? `${s.unseen.right} of ${s.unseen.of}` : '-'] : []),
        money(s.dollarsPer1000) + tie(s),
        ...(timed ? [s.results.length ? `${(s.ms / 1000).toFixed(1)} s` : '-'] : []),
        VERDICTS[s.verdict],
      ]),
    ],
    width,
  );
}

/** One line for each field. */
export function fields(scored: Scored[], width?: number): string {
  const names = [...new Set(scored.flatMap((s) => [...s.fields.keys()]))];
  return table(
    [
      ['Field', ...scored.map((s) => s.model)],
      ...names.map((n) => [
        n || '(answer)',
        ...scored.map((s) => percent(s.fields.get(n) ?? { right: 0, of: 0 })),
      ]),
    ],
    width,
  );
}

/** What the table can't say: why a model that got most right doesn't pass, or can't be judged yet. */
export function notes(scored: Scored[]): string {
  const answers = (n: number) => (n === 1 ? '1 answer was' : `${n} answers were`);
  return scored
    .flatMap((s) => {
      const { cutOff, refused, notJson, failed } = s.noAnswer;
      const stopped = s.results
        .flatMap((r) => r.checks)
        .some((c) => c.why?.startsWith(RULE_STOPPED));
      const now = s.results[0]?.answer.call.question.maxTokens;
      return [
        ...(cutOff
          ? [`${answers(cutOff)} cut off. Raise "maxTokens" (now ${now}) before you judge it.`]
          : []),
        ...(refused ? [`${answers(refused)} refused.`] : []),
        ...(notJson ? [`${answers(notJson)} not JSON.`] : []),
        ...(failed ? [`${answers(failed)} not usable.`] : []),
        ...(s.mustMissed.length
          ? [`It got ${s.mustMissed.join(', ')} wrong, and you said that must be right.`]
          : []),
        ...(s.unseenMust
          ? ['It got something wrong in an unseen case that you said must be right.']
          : []),
        ...(stopped
          ? [
              'A rule of your own stopped with an error, and that counts as wrong. Look at your rule before you judge the model.',
            ]
          : []),
        ...(s.unsteady
          ? [
              `${s.unsteady === 1 ? '1 case was' : `${s.unsteady} cases were`} right only some of the time.`,
            ]
          : []),
      ].map((text) => `- ${s.model}: ${text}`);
    })
    .join('\n');
}

function miss({ at, expected, actual, why }: Check): string {
  const name = at || 'the answer';
  const is = actual === undefined ? 'is missing' : `is ${show(actual)}`;
  if (why?.startsWith(RULE_STOPPED))
    return `${why.replace('your rule', `your rule for ${name}`)}. In the answer, ${name} ${is}`;
  if (why?.startsWith('should')) return `${name} ${why}, but ${is}`;
  const because = why ? ` (${why})` : '';
  if (expected === undefined) return `${name} should not be there, but ${is}${because}`;
  const rule =
    typeof expected === 'object' && Object.keys(expected ?? {}).some((k) => k.startsWith('$'));
  return `${name} should ${rule ? 'fit' : 'be'} ${show(expected)}, but ${is}${because}`;
}

function whyWrong({ answer, checks }: Result): string[] {
  if (!answer.none)
    return checks.filter((c) => !c.ok).flatMap((c) => [miss(c), ...(c.hint ? [c.hint] : [])]);
  const said = answer.none === 'notJson' && answer.reply?.text;
  return [NONE[answer.none] + (said ? `: ${show(short(said, 60))}` : '')];
}

/**
 * What a model got wrong, in plain words, for the first `most` cases. An unseen case is only
 * counted, so that it stays unseen.
 */
export function misses(s: Scored, most = Infinity): string {
  const wrong = s.results.filter((r) => !r.ok);
  const times = new Map<string, number>();
  for (const r of wrong) {
    const { id, text, unseen } = r.answer.call.case;
    if (unseen) continue;
    const lines = [`${id}: ${JSON.stringify(short(text, 60))}`, ...whyWrong(r)].join('\n  ');
    times.set(lines, (times.get(lines) ?? 0) + 1);
  }
  const lines = [...times]
    .slice(0, most)
    .map(([text, n]) => `- ${n > 1 ? text.replace(/$/m, `, ${n} times`) : text}`);
  if (times.size > most) lines.push(`- and ${times.size - most} more: --misses shows them all`);
  const hidden = wrong.filter((r) => r.answer.call.case.unseen).length;
  if (hidden) lines.push(`- and ${hidden} unseen`);
  return lines.join('\n');
}

const keptOrWhy = ({ kept, error, helped, broke }: FixReport): string => {
  if (kept) return helped.length ? 'yes' : 'yes: it corrects a part';
  if (error) return `no: it stopped with an error (${short(error, 100)})`;
  return broke.length ? 'no: it breaks some' : 'no: it helps nothing';
};

export const fixes = (reports: FixReport[], width?: number): string =>
  table(
    [
      ['Fix', 'Now right', 'Now wrong', 'Kept'],
      ...reports.map((r) => [r.name, `${r.helped.length}`, `${r.broke.length}`, keptOrWhy(r)]),
    ],
    width,
  );

/** The careful words at the end. */
export function sentence({ rows: scored, cheapest, onItsOwn = [] }: RunResult): string {
  const waiting = scored.filter((s) => s.verdict === 'not finished').map((s) => s.model);
  const rest = [
    ...(waiting.length ? [` Not finished, so not compared: ${waiting.join(', ')}.`] : []),
    ...onItsOwn.map(
      ({ model, dollarsPer1000, fixes: names }) =>
        ` ${model} would pass at ${money(dollarsPer1000)} with ${names.map((n) => JSON.stringify(n)).join(' and ')}, which was left out because it breaks right answers of another model. To use it, take the other models out of the job.`,
    ),
  ].join('');
  if (cheapest) {
    const { verdict, model, dollarsPer1000 } = cheapest;
    const cases = cheapest.results.map((r) => r.answer.call.case);
    const n = different(cases);
    const only = n === 1 ? '1 case' : `${n} ${n < cheapest.cases ? 'different cases' : 'cases'}`;
    const tied = tiedWith(cheapest, scored);
    const unknown = scored.filter((s) => passes(s) && s.dollarsPer1000 === undefined);
    return (
      [
        `Cheapest that passes here: ${model}, ${money(dollarsPer1000)} per 1,000 questions.`,
        ...(tied.length
          ? [
              `${tied.map((s) => `${s.model} (${s.right} of ${s.cases} right)`).join(', ')} cost the same: ${tied.some((s) => s.right / s.cases === cheapest.right / cheapest.cases) ? 'where as many were right, the choice is yours' : 'this one got more right'}.`,
            ]
          : []),
        ...(tooFew(cases)
          ? [`With ${only} it could be luck: that is too few to choose by.`]
          : verdict === 'maybe luck'
            ? [`With ${only} it could still be luck: more cases would tell.`]
            : []),
        ...(unknown.length
          ? [`Also passing, at an unknown cost: ${unknown.map((s) => s.model).join(', ')}.`]
          : []),
      ].join(' ') + rest
    );
  }
  const good = scored.filter(passes);
  if (good.length)
    return `These pass, but their cost is unknown: ${good.map((s) => s.model).join(', ')}.${rest}`;
  if (waiting.length === scored.length) return 'No model has answered every case yet.';
  const [best] = scored
    .filter((s) => s.verdict === 'no')
    .sort((a, b) => b.right / b.cases - a.right / a.cases);
  return `No model passes. The best was ${best!.model}, with ${best!.right} of ${best!.cases} cases right.${rest}`;
}

/** The winner in a product's own code: the same request, settings and fixes as in this run. */
export function code({ cheapest, fixes: tried }: RunResult, job: ReadyJob, file: string): string {
  const model = cheapest?.results[0]?.answer.call.model;
  // Your own function is in your code already.
  if (!model || typeof model.provider === 'function') return '';
  const { provider, company, id, thinking, settings, price } = model;
  // Only a price that the job gives. The list comes with the tool, and Ollama is free anyway.
  const ownPrice = price !== priceOf(company, id) && company !== 'ollama';
  const name = `${company}:${id}`;
  const extra = {
    ...(thinking && { thinking }),
    ...(Object.keys(settings).length && { settings }),
    ...(ownPrice && { price }),
  };
  const entry = Object.keys(extra).length ? { model: name, ...extra } : name;
  const kept = tried.filter((f) => f.kept).map((f) => f.name);
  const own = [
    ...(Object.hasOwn(COMPANIES, company) ? [] : ['  providers: job.providers,']),
    ...(kept.length
      ? [`  fixes: job.fixes?.filter((f) => ${JSON.stringify(kept)}.includes(f.name)),`]
      : []),
  ];
  return [
    'To use it in your own code (npm install ../cheapest-that-passes, or wherever your clone is):',
    '',
    "import { ask } from 'cheapest-that-passes';",
    `import job from './${basename(file)}'${file.endsWith('.json') ? " with { type: 'json' }" : ''};`,
    '',
    `const { ${job.want} } = await ask(${JSON.stringify(entry)}, {`,
    '  instructions: job.instructions,',
    "  input: 'your text',",
    ...(job.schema ? ['  schema: job.schema,'] : []),
    ...(job.want === 'text' ? ["  want: 'text',"] : []),
    `  maxTokens: ${job.maxTokens},`,
    ...(own.length ? ['}, {', ...own] : []),
    '});',
    ...(provider.key ? ['', `It reads ${provider.key} from the environment.`] : []),
  ].join('\n');
}
