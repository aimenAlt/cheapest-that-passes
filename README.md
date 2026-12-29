# cheapest-that-passes

Say your product sorts support emails with an AI model. A dear model does it well. Could one that costs a tenth do it too?

Write down some emails and the answers you want. This tool asks several models the same questions, checks only the parts
you care about, and names the cheapest one that gets them right. Then it gives you the code to use it.

```text demo
| Model         | Cases right | Likely     | Unseen | Cost per 1,000 | Passes                    |
| ------------- | ----------- | ---------- | ------ | -------------- | ------------------------- |
| pretend:large | 12 of 12    | 75 to 100% | 3 of 3 | $0.81          | yes, but it could be luck |
| pretend:small | 10 of 12    | 55 to 96%  | 2 of 3 | $0.0234        | no                        |
...
| Fix                                    | Now right | Now wrong | Kept               |
| -------------------------------------- | --------- | --------- | ------------------ |
| Shouting is not urgent by itself       | 1         | 0         | yes                |
...
| pretend:small | 12 of 12    | 75 to 100% | 3 of 3 | $0.0234        | yes, but it could be luck |
...
Cheapest that passes here: pretend:small, $0.0234 per 1,000 questions. With 12 cases it could be luck: that is too few to choose by.
```

This is the tool's own demo. Its models, answers and prices are made up. **The built-in companies are not tried on a real
service yet.** The requests follow what each company publishes, and the tests use stand-ins.

It works for any answer that is at least partly right or wrong: a label, a type, an amount, an action. It can't judge how well
something is written.

## Why this and not promptfoo?

[promptfoo](https://github.com/promptfoo/promptfoo) does far more: many kinds of checks, a web view, grading by another model.
Take it if you need that. This tool is small and does one thing:

- one JSON file is the whole setup, and there is nothing else to install with it
- it grades only the fields you list, and lists may come in any order
- it says when a good score could be luck
- it tries small corrections in code on the answers it has kept, for free

## Start

You need [Node](https://nodejs.org) 22.18 or later. The demo needs no account and no key:

```sh
git clone https://github.com/aimenAlt/cheapest-that-passes && cd cheapest-that-passes
npm install
npm run demo
```

**1. Write a first job** in an empty folder beside the clone:

```sh
mkdir ../my-job && cd ../my-job
npm init -y
npm install ../cheapest-that-passes
npx cheapest-that-passes init
```

This writes `job.json`, looks for the keys you have, and says where to get one.

**2. Add a key** to a file called `.env` beside the job, and run `init` again. It fills in two models for each key.

```text .env
OPENAI_API_KEY=your-key
```

**3. Put in your own examples.** Each case has an `input` and the answer you `expect`.

```json job.json
{
  "instructions": "Sort a customer email. Answer with JSON: {\"team\": \"billing\", \"tech\" or \"sales\", \"urgent\": true or false, \"summary\": a few words}.",
  "models": ["openai:gpt-6-luna", "openai:gpt-6.1-terra"],
  "cases": [
    {
      "input": "I was charged twice, please fix this today!",
      "expect": { "team": "billing", "urgent": true, "summary": "Charged twice" }
    },
    {
      "input": "Do you have a plan for schools?",
      "expect": { "team": "sales", "urgent": false, "summary": "Asks about a school plan" }
    }
  ],
  "grade": { "summary": "filled" }
}
```

Only what you write in `expect` is checked. Under `grade` you say how a field counts. Here there has to be a summary, in any
words.

| Answer to case 1                                                     | Right?               |
| -------------------------------------------------------------------- | -------------------- |
| `{ "team": "billing", "urgent": true, "summary": "Wants a refund" }` | yes                  |
| `{ "team": "billing", "urgent": true, "summary": "" }`               | no, summary is empty |
| `{ "team": "tech", "urgent": true, "summary": "Charged twice" }`     | no, wrong team       |

**4. Run it.**

```sh
npx cheapest-that-passes job.json
```

First you see, for free, what will be checked, who gets your text and what it can cost:

```text preview
What is checked
- A model passes when 2 of 2 cases are fully right.
- Must be exactly what you wrote: team, urgent
- Must be filled in, whatever it says, and empty where you expect nothing: summary
- Only what you wrote in "expect" is checked. Anything else in an answer is let through.

Who gets your text
- OpenAI, at https://api.openai.com, with the key in OPENAI_API_KEY: openai:gpt-6-luna, openai:gpt-6.1-terra
```

Nothing is sent before you answer `y`. A run aims to stop before $1, or before what you give with `--max-dollars`. It can cost
more when a company doesn't keep to the longest answer, or when you ask a model without a known price.

**5. Add cases.** Two only show that everything works. From 20 the result starts to mean something, and from 35 it can be clear.
Every answer is kept in `job.answers.jsonl`, so nothing is paid for twice. Let one run end before you start the next.

## Say what counts

```json part
{
  "cases": [
    {
      "input": "Please send 3 blue mugs to Ana by Friday 13 March 2026",
      "expect": {
        "action": "create_order",
        "customer": "Ana",
        "note": "Send the mugs",
        "topic": { "$new": ["Returns", "Repairs"] }
      }
    }
  ],
  "grade": { "customer": "loose", "note": "filled" },
  "must": ["action"]
}
```

- `action` has to be exactly this. It is under `must`, so one mistake here and the model fails.
- `customer` may also be `"ana"`: capitals and extra spaces don't matter.
- `note` has to be there, in any words.
- `topic` has to be a new name, and not one of the two that exist.

| Answer                                                                                  | Right?                        |
| --------------------------------------------------------------------------------------- | ----------------------------- |
| `{ "action": "create_order", "customer": "ana", "note": "3 mugs", "topic": "Orders" }`  | yes                           |
| `{ "action": "create_order", "customer": "Ana", "note": "3 mugs", "topic": "repairs" }` | no, that topic exists already |

## Add a model

Built in are `openai:`, `anthropic:`, `google:`, `xai:`, `mistral:`, `deepseek:`, `groq:`, `openrouter:` and `ollama:`
(models on your own computer). Set the key and write `"company:model"`. A service that copies OpenAI's chat needs one line. Any
other needs a small class with two methods. Code that you already have can take part as a function.
[Add a model](docs/add-a-model.md) shows all four.

## Use the winner

The report ends with code like this. `ask` sends the same request as the run did:

```ts use.ts
import { ask } from 'cheapest-that-passes';
import job from './job.json' with { type: 'json' };

const { json, why, dollars } = await ask('openai:gpt-6-luna', {
  instructions: job.instructions,
  input: 'My invoice is wrong, can you help?',
});
if (json === undefined) console.log('No answer:', why);
else {
  const { team } = json as { team: string }; // Tells TypeScript what you expect. It checks nothing.
  console.log(team, dollars);
}
```

A cheap model often has one bad habit that a few lines of code can correct. [Correct and use a model](docs/correct-and-use.md)
shows how, and has everything about `ask`.

## Limits, honestly

- **A few cases prove little.** With 10 cases, a model that is right 80% of the time still passes a 90% bar about 4 times in 10.
- **The money limit is an aim, for one run.** It depends on correct prices, and on companies that respect the longest answer.
  xAI doesn't count thinking in it. Costs use the normal price, without discounts.
- **It checks one question and one answer.** Chats, images, sound and real tool calls are not covered.
- **Your cases go to the companies you list.** Leave out real people's data.
- **A `job.ts` is a program.** It runs as soon as it is loaded, and can read your keys. Don't open one from someone you don't
  trust.
- **A `job.json` from someone else** can only name keys that end in `_API_KEY`. Before a key from your environment goes to an
  address that isn't built in, you are asked, also with `--yes`. Still read "Who gets your text" first.

## All pages

- [Rules](docs/rules.md): every way to say what counts
- [Recipes](docs/recipes.md): a label, a receipt, an action, reviews with subjects
- [Settings](docs/settings.md): everything a job can have
- [Add a model](docs/add-a-model.md): built in, one line, a class, a function
- [Correct and use a model](docs/correct-and-use.md): fixes, unseen cases, `ask` and `run`
- [Companies](docs/companies.md): keys, models, prices and limits
- [When something goes wrong](docs/when-something-goes-wrong.md): what the messages mean and what to do

The folder `examples` has three larger jobs that run without a key. To work on the tool: `npm test`, `npm run typecheck` and
`deno task test`. The tests need no network, and they check every example in these pages. Prices come from
[LiteLLM](https://github.com/BerriAI/litellm)'s public list.

## License

[MIT](LICENSE)
