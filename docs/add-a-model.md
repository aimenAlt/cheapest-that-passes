# Add a model

There are four ways. Take the first one that fits.

1. [Built in](#built-in): add a key.
2. [One line](#one-line): the service copies OpenAI's chat format.
3. [A class](#a-class): any other service.
4. [A function](#a-function): code you already have.

A model is always written as `company:model`. The part before the colon says who is asked.

## Built in

OpenAI, Anthropic (Claude), Google (Gemini), xAI (Grok), Mistral, DeepSeek, Groq, OpenRouter, and Ollama on your own computer.

Put the key in a file called `.env` beside the job. Or set it in the environment.

```text .env
ANTHROPIC_API_KEY=your-key
```

Then write the model in the job:

```json part
{ "models": ["anthropic:claude-haiku-5-5"] }
```

[Companies](companies.md) has the name of each key, the page where you make it, and models to start with. To list all the
models with a known price:

```sh
npx cheapest-that-passes models
```

A model that is not in the list works too. Give it a price, in dollars for a million tokens. Without a price, the tool can't
hold your money limit.

```json part
{ "models": [{ "model": "groq:a-new-model", "price": { "input": 0.2, "output": 0.6 } }] }
```

Some companies ask more for long inputs. `over` is the price once the input is longer than that many tokens:

```json part
{
  "models": [
    {
      "model": "groq:a-new-model",
      "price": { "input": 1, "output": 4, "over": { "tokens": 200000, "input": 2, "output": 6 } }
    }
  ]
}
```

## One line

Many services say that they are "OpenAI compatible". They need only an address and the name of a key. This works in `job.json`:

```json part
{
  "providers": {
    "acme": { "url": "https://api.acme.example/v1", "key": "ACME_API_KEY" }
  },
  "models": [{ "model": "acme:big", "price": { "input": 1, "output": 4 } }]
}
```

- `url` is the address up to, and without, `/chat/completions`. It has to start with `https://`. Only a program on your own
  computer may use `http://`.
- `key` is the **name** of the key, never the key itself. The key goes in `.env`. The name has to end in `_API_KEY`, so that a
  job from someone else can't ask for your other secrets. If yours has another name, put it in `.env` under a new one.
- `keyHeader` is for a service that wants the key in a header with another name, such as `"api-key"`.
- `"schema": false` is for a service that can't take a JSON Schema. The tool then puts the schema in the instructions.

A program on your own computer often needs no key. If the model itself runs there, say that it costs nothing:

```json part
{
  "providers": { "local": { "url": "http://localhost:8080/v1" } },
  "models": [{ "model": "local:my-model", "price": { "input": 0, "output": 0 } }]
}
```

Some programs only pass your question on to a company that charges. Then write what that company asks.

## A class

For a service with a format of its own. You write what to send and how to read the reply. The tool does the rest: the key,
sending, waiting, trying again, costs, the money limit and keeping answers.

A class is code, so it needs a `job.ts` and the package:

```sh
npm install --save-dev ../cheapest-that-passes
npm pkg set type=module
```

The first line takes the package from your clone of the repository. The second tells Node that your files are modern JavaScript.

Say that Acme takes `{ model, system, prompt, limit }` and answers with `{ output, stop, tokens_in, tokens_out }`. The whole
class is:

```ts acme.ts
import { Provider, type Question, type Reply } from 'cheapest-that-passes';

export class Acme extends Provider {
  override url = 'https://api.acme.example/v1';
  override key = 'ACME_API_KEY'; // the key's name, never the key

  request(q: Question) {
    const body = { model: q.model, system: q.instructions, prompt: q.input, limit: q.maxTokens };
    return { path: '/generate', body };
  }

  read(reply: any): Reply {
    return {
      text: reply.output,
      ending: reply.stop === 'limit' ? 'cut off' : 'done',
      inputTokens: reply.tokens_in,
      outputTokens: reply.tokens_out,
    };
  }
}
```

Use it in the job:

```ts job.ts
import { defineJob } from 'cheapest-that-passes';
import { Acme } from './acme.ts';

export default defineJob({
  instructions: 'Sort the email. Answer with JSON: {"team": "billing" or "tech"}.',
  providers: { acme: new Acme() },
  models: [{ model: 'acme:big', price: { input: 1, output: 4 } }],
  cases: [{ input: 'I was charged twice', expect: { team: 'billing' } }],
});
```

```sh
npx cheapest-that-passes job.ts
```

### What request gets

| In the question | What it is                                                                                   |
| --------------- | -------------------------------------------------------------------------------------------- |
| `model`         | The model's name, without the part before the colon                                          |
| `instructions`  | What the model is told                                                                       |
| `input`         | The text to work on                                                                          |
| `want`          | `"json"` or `"text"`. Use it if the service has a switch for JSON                            |
| `maxTokens`     | The longest answer. Send it, or the money limit can't hold and `--yes` won't ask this model  |
| `schema`        | A JSON Schema, if the job has one. If you don't use it, the tool puts it in the instructions |
| `thinking`      | `"off"`, `"low"`, `"medium"` or `"high"`, if the job asks for it                             |

The same question must always give the same request. Leave out times and random values. Otherwise kept answers couldn't be
found again, so the tool stops before it asks.

### What read returns

| In the reply   | What it is                                                             |
| -------------- | ---------------------------------------------------------------------- |
| `text`         | The answer, without the model's thinking                               |
| `ending`       | `"done"`, `"cut off"`, `"refused"` or `"failed"`                       |
| `inputTokens`  | All tokens read, also those the service had stored                     |
| `outputTokens` | All tokens written, thinking included                                  |
| `dollars`      | The cost, if the service says it. It is then used instead of the price |

Leave out a count you don't know. Never write 0 for it: the model would look free.

### More that a class can do

This version sends the key in another header, uses the schema, knows two levels of thinking, and tells the tool when the
service broke down half-way:

```ts acme-more.ts
import { CallError, type Question, SetupError } from 'cheapest-that-passes';
import { Acme } from './acme.ts';

export class AcmeMore extends Acme {
  override headers(key: string) {
    return { 'x-acme-key': key };
  }

  override request(q: Question) {
    const { path, body } = super.request(q);
    if (q.thinking && !['off', 'high'].includes(q.thinking))
      throw new SetupError('Acme only has "thinking": "off" or "high"');
    return {
      path,
      body: {
        ...body,
        ...(q.schema && { answer_schema: q.schema }),
        ...(q.thinking && { think: q.thinking === 'high' }),
      },
    };
  }

  override read(reply: any) {
    if (reply.stop === 'crashed') throw new CallError('server', 'Acme broke off half-way');
    return super.read(reply);
  }
}
```

If the service doesn't count thinking in the longest answer, add `override thinksPastLimit = true;`. The tool then warns that a
run can cost more than your limit.

You can also start from a built-in company: `OpenAI`, `Anthropic`, `Google`, `XAI`, `Mistral`, `DeepSeek`, `Groq`,
`OpenRouter`, `Ollama`, and `OpenAICompatible` for the rest. This is OpenAI on Microsoft Azure. It is not tried on a real
service yet.

```ts azure.ts
import { OpenAI } from 'cheapest-that-passes';

export class Azure extends OpenAI {
  override url = 'https://my-name.openai.azure.com/openai/v1';
  override key = 'AZURE_OPENAI_API_KEY';
  override keyHeader = 'api-key';
}
```

After `azure:`, write the name that you gave the model in Azure. It needs a `price`.

### Test your class

`testProvider` checks a class without a key and without a network. Give it replies of the service and what your class should
read in them. Copy the replies from the service's documentation. A good answer and one that was cut off are needed. Add
a refusal, an answer with thinking, and one with stored tokens if the service has them.

```ts acme.test.ts
import { testProvider } from 'cheapest-that-passes/test';
import { Acme } from './acme.ts';

testProvider(new Acme(), {
  good: {
    reply: { output: '{"team":"billing"}', stop: 'end', tokens_in: 40, tokens_out: 9 },
    reads: { text: '{"team":"billing"}', ending: 'done', inputTokens: 40, outputTokens: 9 },
  },
  'cut off': {
    reply: { output: '{"team":"bil', stop: 'limit', tokens_in: 40, tokens_out: 5 },
    reads: { text: '{"team":"bil', ending: 'cut off', inputTokens: 40, outputTokens: 5 },
  },
  'no counts': {
    reply: { output: '{}', stop: 'end' },
    reads: { text: '{}', ending: 'done' },
  },
});
console.log('Acme works with these replies');
```

```sh
node acme.test.ts
```

It throws an error that says what to change. It also finds a request that forgets the model, the instructions, the input or
the longest answer, a request that is different each time, and a key in the wrong place.

It can't tell you whether the service accepts the request. Only one real question can. Try one case with a small limit:

```sh
npx cheapest-that-passes job.ts --max-dollars 0.05
```

If `read` had a mistake, correct it and run again. The replies are kept, so they are read again for free.

## A function

For code you already have: your current rules, an SDK, or a service that needs two calls. It gets the same question and
returns the same reply as above. Compare it with the models to see whether changing is worth it.

```ts compare.ts
import { defineJob } from 'cheapest-that-passes';

const myRules = (text: string) => ({ team: /charge|invoice/i.test(text) ? 'billing' : 'tech' });

export default defineJob({
  instructions: 'Sort the email. Answer with JSON: {"team": "billing" or "tech"}.',
  providers: {
    mine: async (q) => ({ text: JSON.stringify(myRules(q.input)), ending: 'done', dollars: 0 }),
  },
  models: ['mine:rules', 'openai:gpt-6-luna'],
  cases: [
    { input: 'I was charged twice', expect: { team: 'billing' } },
    { input: 'The page is white', expect: { team: 'tech' } },
  ],
});
```

- `dollars: 0` is right for code that costs nothing. If it calls a paid service, give the real cost, or give token counts and
  a `price`. The money limit can only count what your function reports.
- A function's answers are kept too. Change the function itself, and it is asked again. But the tool can't see a change in
  code that your function calls, such as `myRules` here. Then change the name in the job, for example to `mine:rules-2`.
