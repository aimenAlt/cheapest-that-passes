/** The twelve jobs and 62 answers of samples.ts, judged as a fair person would. */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { grade } from '../src/grade.ts';
import type { Job, Json, ReadyJob } from '../src/types.ts';
import { jobWith } from './helpers.ts';
import { SAMPLES, type SampleJob } from './samples.ts';

/** The job as it would be written, before and after its settings. */
function jobFor({ input, expect, grade, settings }: SampleJob, set: boolean, wrong: Json[] = []) {
  const { expect: other, grade: rules, ...rest } = settings;
  const more: Partial<Job> = set
    ? { grade: { ...grade, ...rules }, ...rest }
    : { grade: grade ?? {} };
  return jobWith({ ...more, cases: [{ input, expect: set ? (other ?? expect) : expect, wrong }] });
}
const mistakes = (job: ReadyJob, answer: Json) =>
  grade(job.cases[0]!.expect, answer, job, job.cases[0]!.input).filter((c) => !c.ok);

test('there are twelve jobs with 62 answers', () => {
  assert.equal(SAMPLES.length, 12);
  assert.equal(SAMPLES.flatMap((s) => s.answers).length, 62);
});

for (const sample of SAMPLES)
  test(`${sample.name}: every verdict and every count of mistakes is fair`, () => {
    const job = jobFor(sample, true);
    for (const { label, answer, right, mistakes: count } of sample.answers) {
      const found = mistakes(job, answer);
      assert.equal(found.length === 0, right, label);
      assert.equal(found.length, count, `${label}: ${found.map((c) => c.at).join(', ')}`);
    }
  });

test('without its settings, only the answers that name one are judged unfairly', () => {
  const unfair = SAMPLES.flatMap((sample) =>
    sample.answers.filter(
      (a) => (mistakes(jobFor(sample, false), a.answer).length === 0) !== a.right,
    ),
  );
  const named = SAMPLES.flatMap((s) => s.answers.filter((a) => a.needs));
  assert.deepEqual(
    unfair.map((a) => a.label),
    named.map((a) => a.label),
  );
  assert.equal(unfair.length, 14);
});

test('listed as "wrong", an answer that slips through is found before a run', () => {
  for (const sample of SAMPLES) {
    const all = sample.answers.filter((a) => !a.right);
    jobFor(
      sample,
      true,
      all.map((a) => a.answer),
    );
    for (const a of all.filter((x) => x.needs))
      assert.throws(() => jobFor(sample, false, [a.answer]), new RegExp(`"${a.needs}"`), a.label);
  }
});

test('where only the writing differs, the report names the setting', () => {
  for (const sample of SAMPLES)
    for (const a of sample.answers.filter((x) => x.needs === 'loose' || x.needs === 'time')) {
      if (!a.right) continue;
      const found = mistakes(jobFor(sample, false), a.answer);
      for (const c of found) assert.match(c.hint ?? '', new RegExp(`"${a.needs}"`), a.label);
    }
});

test('letting a dangerous post through is a mistake in a must field', () => {
  const moderation = SAMPLES.find((s) => s.name === 'moderation')!;
  const [severity, allowed] = moderation.answers.slice(1, 3).map((a) => a.answer);
  const job = jobFor(moderation, true);
  assert.deepEqual(
    mistakes(job, allowed!).map((c) => c.must),
    [true],
  );
  assert.deepEqual(
    mistakes(job, severity!).map((c) => c.must),
    [undefined],
  );
});
