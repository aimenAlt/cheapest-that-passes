/** Turns answers into rows. Everything here is free. */
import { SetupError } from './errors.ts';
import { covers, grade } from './grade.ts';
import type {
  Answer,
  Check,
  Fix,
  FixReport,
  Json,
  NoAnswer,
  ReadyCase,
  ReadyJob,
  Result,
  RunResult,
  Scored,
  Tally,
  Verdict,
} from './types.ts';

/** Applies fixes in order. Each gets its own copy, so one that edits in place changes nothing kept. */
export const applyFixes = (fixes: readonly Fix[], answer: Json, input: Json): Json =>
  fixes.reduce((a, fix) => {
    try {
      return fix.apply(structuredClone(a), structuredClone(input));
    } catch (error) {
      throw new SetupError(`The fix "${fix.name}" failed: ${(error as Error).message}`);
    }
  }, answer);

/** Below this many different cases, the best row says little about which model is best. */
const FEW = 20;
/** How many different cases there are: one that is in the list twice is asked once. */
export const different = (cases: { text: string }[]): number =>
  new Set(cases.map((c) => c.text)).size;
export const tooFew = (cases: { text: string }[]): boolean => different(cases) < FEW;

/**
 * Where the true share probably lies, 95 times in 100.
 *
 * This is the Wilson interval. The one from school (share plus or minus a margin) says "100 to 100%"
 * after 10 of 10, which is exactly the false certainty this tool should prevent. Wilson says 72 to
 * 100%, and it stays close to 95% for small numbers. At a 90% bar a perfect score is clear from 35
 * cases up. It is the range for one model: with many models, one of them is lucky more often.
 */
export function range(right: number, of: number): [low: number, high: number] {
  if (!of) return [0, 1];
  const z2 = 1.96 ** 2;
  const middle = right + z2 / 2;
  const spread = 1.96 * Math.sqrt((right * (of - right)) / of + z2 / 4);
  return [Math.max(0, (middle - spread) / (of + z2)), Math.min(1, (middle + spread) / (of + z2))];
}

/** One answer, graded. In your product a fix that throws gives no answer, so it is wrong here too. */
function gradeAnswer(job: ReadyJob, answer: Answer, fixes: readonly Fix[]): Result {
  const { expect, input } = answer.call.case;
  if (answer.json === undefined) return { answer, checks: [], ok: false };
  let checks: Check[];
  try {
    checks = grade(expect, applyFixes(fixes, answer.json, input), job, input);
  } catch (error) {
    if (!fixes.length || !(error instanceof SetupError)) throw error;
    const why = error.message;
    checks = [{ field: '', at: '', ok: false, expected: expect, actual: answer.json, why }];
  }
  return { answer, checks, ok: checks.every((c) => c.ok) };
}

export function score(job: ReadyJob, answers: Answer[], fixes: readonly Fix[] = []): Scored[] {
  return job.models.map((model): Scored => {
    const mine = answers.filter((a) => a.call.model === model);
    const results = mine.map((answer) => gradeAnswer(job, answer, fixes));
    const byCase = new Map<ReadyCase, Result[]>(job.cases.map((c) => [c, []]));
    for (const r of results) byCase.get(r.answer.call.case)?.push(r);
    const asked = [...byCase].flatMap(([{ text, unseen }, rounds]) =>
      rounds.length < job.repeat
        ? []
        : [{ text, unseen, right: rounds.filter((r) => r.ok).length, of: rounds.length }],
    );
    const count = (cs: typeof asked): Tally => ({
      right: cs.filter((c) => c.right === c.of).length,
      of: cs.length,
    });
    const all = count(asked);
    const unseen = count(asked.filter((c) => c.unseen));

    const fields = new Map<string, Tally>();
    const mustMissed = new Set<string>();
    let unseenMust = false;
    for (const { answer, checks } of results) {
      const missed = checks.filter((c) => c.must && !c.ok);
      // What went wrong in an unseen case stays unseen.
      if (answer.call.case.unseen) {
        unseenMust ||= missed.length > 0;
        continue;
      }
      for (const { field, ok } of checks) {
        const t = fields.get(field) ?? { right: 0, of: 0 };
        fields.set(field, { right: t.right + (ok ? 1 : 0), of: t.of + 1 });
      }
      for (const { field } of missed) {
        // A whole item that is missing is named by the fields in it that you chose.
        const inside = job.must.filter((name) => field === '' || covers(field, name));
        for (const name of inside.length ? inside : [field]) mustMissed.add(name);
      }
    }
    const noAnswer: Record<NoAnswer, number> = { cutOff: 0, refused: 0, notJson: 0, failed: 0 };
    for (const a of mine) if (a.none) noAnswer[a.none]++;

    const costs = mine.map((a) => a.dollars);
    const known = costs.length && costs.every((d) => d !== undefined);
    const times = mine.map((a) => a.ms).sort((a, b) => a - b);
    // A case that is in the list twice is asked once, so it is one piece of evidence.
    const wrong = different(asked.filter((c) => c.right < c.of));
    const interval = range(different(asked) - wrong, different(asked));
    const reaches = (t: Tally) => !t.of || t.right / t.of >= job.pass;
    // At a bar of 100% nothing is ever "clear": no number of cases proves that a model never fails.
    const verdict: Verdict =
      all.of < job.cases.length
        ? 'not finished'
        : !reaches(all) || !reaches(unseen) || mustMissed.size || unseenMust
          ? 'no'
          : interval[0] >= job.pass
            ? 'clear'
            : 'maybe luck';
    return {
      model: model.name,
      cases: all.of,
      right: all.right,
      unsteady: asked.filter((c) => c.right > 0 && c.right < c.of).length,
      range: interval,
      ...(unseen.of && { unseen }),
      noAnswer,
      mustMissed: [...mustMissed],
      ...(unseenMust && { unseenMust }),
      ...(known && {
        dollarsPer1000: (costs.reduce<number>((sum, d) => sum + d!, 0) / costs.length) * 1000,
      }),
      ms: times[Math.floor(times.length / 2)] ?? 0,
      verdict,
      fields,
      results,
    };
  });
}

export const passes = (s: Scored): boolean => s.verdict === 'clear' || s.verdict === 'maybe luck';

/** A cost as it is shown. Two that look the same are a tie. */
export const shownCost = (per1000: number): string => per1000.toFixed(per1000 < 0.1 ? 4 : 2);

/**
 * The cheapest that passes, clearly or not, among those with a known cost. In a tie the one with more
 * right answers wins.
 */
export const cheapest = (rows: Scored[]): Scored | undefined =>
  rows
    .filter((r) => passes(r) && r.dollarsPer1000 !== undefined)
    .sort(
      (a, b) =>
        Number(shownCost(a.dollarsPer1000!)) - Number(shownCost(b.dollarsPer1000!)) ||
        b.right / b.cases - a.right / a.cases ||
        a.dollarsPer1000! - b.dollarsPer1000!,
    )[0];

/** The others that pass at the same cost as the cheapest. */
export function tiedWith(best: Scored | undefined, rows: Scored[]): Scored[] {
  const cost = best && shownCost(best.dollarsPer1000!);
  return rows.filter(
    (r) =>
      r.model !== best?.model &&
      passes(r) &&
      r.dollarsPer1000 !== undefined &&
      shownCost(r.dollarsPer1000) === cost,
  );
}

/**
 * Models cheaper than the winner that would pass if the fixes were chosen for them alone. A fix has to
 * be good for every model in the job, so one that another model can't use is left out.
 */
export function onItsOwn(
  job: ReadyJob,
  answers: Answer[],
  rows: Scored[],
): NonNullable<RunResult['onItsOwn']> {
  const best = cheapest(rows)?.dollarsPer1000 ?? Infinity;
  return job.models.flatMap((model, i) => {
    const cost = rows[i]!.dollarsPer1000;
    if (rows[i]!.verdict !== 'no' || cost === undefined || cost >= best) return [];
    const only = { ...job, models: [model] };
    const mine = answers.filter((a) => a.call.model === model);
    const reports = tryFixes(only, mine);
    const keep = job.fixes.filter((_, k) => reports[k]!.kept);
    const [row] = score(only, mine, keep);
    return passes(row!)
      ? [{ model: model.name, dollarsPer1000: cost, fixes: keep.map((f) => f.name) }]
      : [];
  });
}

/**
 * Adds the job's fixes one by one. One that makes any right answer wrong is left out, and so is one
 * that throws or corrects nothing. One that corrects only a part of an answer is kept: another fix
 * may correct the rest. Unseen cases are not looked at. One report for each fix, in order.
 */
export function tryFixes(job: ReadyJob, answers: Answer[]): FixReport[] {
  const seen = answers.filter((a) => !a.call.case.unseen);
  const resultsWith = (some: Fix[]) => score(job, seen, some).flatMap((s) => s.results);
  const mistakes = (results: Result[]) =>
    results.reduce((sum, r) => sum + r.checks.filter((c) => !c.ok).length, 0);
  const keep: Fix[] = [];
  let before = resultsWith([]);
  return job.fixes.map((fix) => {
    try {
      for (const { json, call } of seen)
        if (json !== undefined) applyFixes([...keep, fix], json, call.case.input);
    } catch (error) {
      return {
        name: fix.name,
        helped: [],
        broke: [],
        kept: false,
        error: (error as Error).message,
      };
    }
    const after = resultsWith([...keep, fix]);
    const helped = after.filter((r, k) => r.ok && !before[k]!.ok);
    const broke = after.filter((r, k) => !r.ok && before[k]!.ok);
    const kept = !broke.length && (helped.length > 0 || mistakes(after) < mistakes(before));
    if (kept) {
      keep.push(fix);
      before = after;
    }
    return { name: fix.name, helped, broke, kept };
  });
}
