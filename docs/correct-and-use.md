# Correct and use a model

- [Correct a cheap model](#correct-a-cheap-model) with a few lines of code
- [Ask it from your product](#ask-it-from-your-product)
- [Run a whole job from code](#run-a-whole-job-from-code)

## Correct a cheap model

A cheap model often has one bad habit, and a few lines of code can correct it. `--misses` lists all it got wrong:

```sh
npx cheapest-that-passes job.json --misses
```

A fix is code, so the job has to be a `job.ts`. Install the package, rename `job.json` to `job.ts`, and put
`export default defineJob(…)` around what is there:

```sh
npm install --save-dev ../cheapest-that-passes
npm pkg set type=module
```

The first line takes the package from your clone of the repository. The second tells Node that your files are modern JavaScript.

```ts job.ts
import { defineJob } from 'cheapest-that-passes';

export default defineJob({
  instructions:
    'Sort the email. Answer with JSON: {"team": "billing" or "tech", "urgent": true or false}.',
  models: ['openai:gpt-6-luna'],
  cases: [
    { input: 'NOBODY CAN LOG IN!!!', expect: { team: 'tech', urgent: true } },
    { input: 'PLEASE ADD DARK MODE!!!', expect: { team: 'tech', urgent: false } },
    { input: 'WHERE IS MY INVOICE?!', expect: { team: 'billing', urgent: false }, unseen: true },
  ],
  fixes: [
    {
      name: 'Shouting is not urgent by itself',
      apply(answer, input) {
        const stopped = /can't|nobody can|is down/i.test(input);
        return stopped ? answer : { ...answer, urgent: false };
      },
    },
  ],
});
```

A fix gets the model's answer and your input, and returns the corrected answer. The tool tries each fix on the answers
it has kept, for free. A fix that breaks a right answer is left out. One that corrects only a part of an answer is kept,
because another fix may correct the rest.

**Mark some cases `unseen: true`.** They are scored apart, and a model has to pass them too. `--misses` only counts them.
Don't look at them while you write fixes. Otherwise your fixes may fit your examples and nothing else.

A fix has to be good for every model in the job. When one would let a cheaper model pass but breaks another, the report says so.

## Ask it from your product

The report ends with code to copy. The [README](../README.md#use-the-winner) has an example.

For a job whose answers are single values, such as a label, ask for text:

```ts use-label.ts
import { ask } from 'cheapest-that-passes';

const { text, ending } = await ask('openai:gpt-6-luna', {
  instructions: 'Choose one label: billing, tech or sales. Answer with the label only.',
  input: 'My invoice is wrong',
  want: 'text',
});
console.log(ending === 'done' ? text : 'No answer');
```

| `ask` takes    | What it is                                                                               |
| -------------- | ---------------------------------------------------------------------------------------- |
| the model      | Written as in the job: `"company:model"`, or with its `thinking`, `settings` and `price` |
| `instructions` | What the model is told                                                                   |
| `input`        | Text, or any JSON                                                                        |
| `want`         | `"json"`, or `"text"` for a single value. JSON unless you change it                      |
| `schema`       | A JSON Schema for the answer                                                             |
| `maxTokens`    | The longest answer allowed, thinking included: 2000 unless you change it                 |

| `ask` returns                 | What it is                                                                 |
| ----------------------------- | -------------------------------------------------------------------------- |
| `json`                        | The answer, corrected by your fixes. Missing when there is none            |
| `why`                         | Why there is no `json`: cut off, refused or not JSON                       |
| `text`                        | What the model wrote, word for word                                        |
| `ending`                      | `"done"`, `"cut off"`, `"refused"` or `"failed"`                           |
| `dollars`                     | What it cost. Missing when that isn't known                                |
| `inputTokens`, `outputTokens` | What was read and written. Missing when the company doesn't say            |
| `alsoCharged`                 | How many failed tries before this answer may have been charged too, if any |

- When there is no reply at all, such as for a wrong key, `ask` throws an error that says what to do.
- If your job gives the model a `price`, give it to `ask` too, or it can't tell the cost. The code in the report has it.
- `ask` reads keys from the environment only. To use your `.env` file: `node --env-file=.env use.ts`.
- With fixes or a provider of your own, give them too: `ask(model, question, { fixes, providers })`.

## Run a whole job from code

For example in a nightly test:

```ts nightly.ts
import { run } from 'cheapest-that-passes';
import job from './job.ts';

const { rows, cheapest, spent } = await run(job, { maxDollars: 1 });
for (const row of rows) console.log(row.model, `${row.right} of ${row.cases}`, row.verdict);
console.log('Cheapest:', cheapest?.model ?? 'none', 'Spent:', spent);
```

In a script you can also use the command. It ends with 0 when a model passes, and with 1 when none does:

```sh
npx cheapest-that-passes job.json --yes --max-dollars 1
```
