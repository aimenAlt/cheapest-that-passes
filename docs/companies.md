# Companies

What you need to know about each built-in company, so that you don't have to read its own pages first.

- **Not tried on a real service yet.** This is true for every company on this page. The requests follow the companies'
  published packages and pages, read in December 2026, and are tested with stand-ins. If a company refuses something, the tool
  prints the company's own words.
- **Prices are in dollars for a million tokens.** They come from [LiteLLM](https://github.com/BerriAI/litellm)'s public list,
  read on the day shown. A token is about four letters of English. Prices change, so look at the company's page before you
  spend much.
- **The models are a place to start**, one cheap and one stronger. They are not advice. Your own cases decide.

To see all models with a known price, with or without a part of the name:

```sh
npx cheapest-that-passes models
npx cheapest-that-passes models mistral
```

## Set a key

Every company but Ollama needs a key. You make it on the company's page. Most also want you to add credit or a card first.

Put the key in a file called `.env` beside the job, one key on each line:

```text .env
OPENAI_API_KEY=your-key
GEMINI_API_KEY=your-other-key
```

A variable in the environment also works, and wins over the file. From `.env` the tool reads only the keys that your job
needs. It sends each key only to its own company. It hides these keys, and every other variable that ends in `_API_KEY`, in
messages and kept answers. `init` adds `.env` to `.gitignore`, so that git
leaves it out.

## One name for every company

These settings have the same name for every company. The tool turns them into the company's own words.

```json part
{
  "maxTokens": 4000,
  "models": [
    "openai:gpt-6-luna",
    { "model": "openai:gpt-6-luna", "thinking": "low" },
    { "model": "anthropic:claude-haiku-5-5", "thinking": "low" }
  ]
}
```

- **`thinking`** is how hard the model thinks before it answers: `off`, `low`, `medium` or `high`. More thinking costs more
  and takes longer. Leave it out, and the company decides. Many models then think. The same model with two levels gets two
  rows, so you can see whether thinking is worth its price.
- **`maxTokens`** is the longest answer, for all models. Thinking counts too, so allow much more than the answer needs.
- **`schema`** is a JSON Schema for the answer, for all models. Without one, the model is told to answer with JSON, and the
  company's switch for "any JSON object" is on where it has one. When all your answers are single values, such as a label or a
  number, plain text is asked for.

What the company gets:

| Company       | `thinking` can be      | `thinking` is sent as          | `maxTokens` is sent as  | `schema` is sent as  |
| ------------- | ---------------------- | ------------------------------ | ----------------------- | -------------------- |
| `openai:`     | off, low, medium, high | `reasoning_effort`             | `max_completion_tokens` | `response_format`    |
| `anthropic:`  | off, low, medium, high | `thinking`, `effort`           | `max_tokens`            | `output_config`      |
| `google:`     | low, medium, high      | `thinkingLevel`                | `maxOutputTokens`       | `responseJsonSchema` |
| `xai:`        | off, low, medium, high | `reasoning_effort`             | `max_completion_tokens` | `response_format`    |
| `mistral:`    | off, low, medium, high | `reasoning_effort`             | `max_tokens`            | `response_format`    |
| `deepseek:`   | off, low, high         | `thinking`, `reasoning_effort` | `max_tokens`            | words                |
| `groq:`       | off, low, medium, high | `reasoning_effort`             | `max_completion_tokens` | `response_format`    |
| `openrouter:` | off, low, medium, high | `reasoning_effort`             | `max_tokens`            | `response_format`    |
| `ollama:`     | off, low, medium, high | `reasoning_effort`             | `max_tokens`            | `response_format`    |

Not every model of a company has every level. If one is refused, the tool says so, and you try another or leave it out. "Words"
means that the schema is added to your instructions.

Anything else goes in `settings`, in the company's own words. It is added to the request as you write it:

```json part
{ "models": [{ "model": "openai:gpt-4.1-mini", "settings": { "temperature": 0 } }] }
```

Some settings change what a company asks, such as `service_tier` and `tools`. The price list doesn't know those prices, so
such a model needs a `price` in the job.

### A schema that most companies take

Give every object `"additionalProperties": false`, and put every field in `required`. For a field that can be empty, allow
`null`. Use only simple words: `type`, `properties`, `required`, `items`, `enum`, `description`.

```json part
{
  "schema": {
    "type": "object",
    "additionalProperties": false,
    "required": ["team", "due"],
    "properties": {
      "team": { "type": "string", "enum": ["billing", "tech"] },
      "due": { "type": ["string", "null"] }
    }
  },
  "cases": [{ "input": "I was charged twice", "expect": { "team": "billing", "due": null } }]
}
```

| Answer                               | Right?         |
| ------------------------------------ | -------------- |
| `{ "team": "billing", "due": null }` | yes            |
| `{ "team": "tech", "due": null }`    | no, wrong team |

Limits such as `minimum`, `pattern` and `maxItems` are refused by some companies. The tool doesn't change your schema. Without
a schema you can compare more models, because all of them can read instructions.

### What none of them can do here

Chats with several messages, images, sound, files, answers that arrive bit by bit, and real tool calls. Requests are sent one
by one, at the normal price. Cheaper batch prices are not used.

## OpenAI

Key: `OPENAI_API_KEY`, from <https://platform.openai.com/api-keys>

<!-- prices openai -->

| Model                  | Input, 2026-12-29 | Output | Long input                          |
| ---------------------- | ----------------- | ------ | ----------------------------------- |
| `openai:gpt-6-luna`    | $0.1              | $0.5   | $0.2 and $0.75, over 272,000 tokens |
| `openai:gpt-6.1-terra` | $1                | $5     | $2 and $7.5, over 272,000 tokens    |

<!-- end -->

- A schema in the form above is followed exactly, says OpenAI. Any other schema is sent as advice, or refused.
- OpenAI is asked not to store the questions (`"store": false`).
- Some models don't think, and refuse the setting `thinking`.

## Anthropic

Its models are called Claude. Key: `ANTHROPIC_API_KEY`, from <https://platform.claude.com/keys/api-keys>

<!-- prices anthropic -->

| Model                         | Input, 2026-12-29 | Output | Long input                         |
| ----------------------------- | ----------------- | ------ | ---------------------------------- |
| `anthropic:claude-haiku-5-5`  | $0.1              | $0.5   | $0.5 and $2.5, over 100,000 tokens |
| `anthropic:claude-sonnet-5-6` | $2                | $10    | the same                           |

<!-- end -->

- Many models think unless you say `"thinking": "off"`. Thinking counts in `maxTokens`, so set it to at least twice what the
  answer needs.
- A schema can't have `oneOf`, `not`, `minimum` or `maximum`, or a part that refers to itself. `additionalProperties` has to be
  `false`.
- An answer that Claude refuses to give is charged for.

## Google

Its models are called Gemini. Key: `GEMINI_API_KEY`, from <https://aistudio.google.com/apikey>

<!-- prices google -->

| Model                          | Input, 2026-12-29 | Output | Long input |
| ------------------------------ | ----------------- | ------ | ---------- |
| `google:gemini-3.5-flash-lite` | $0.3              | $2.5   | the same   |
| `google:gemini-3.8-flash`      | $1.5              | $7.5   | the same   |

<!-- end -->

- Newer models can't stop thinking altogether, so `"thinking": "off"` is refused before anything is sent. `low` is the least.
  Models whose name starts with `gemini-1` or `gemini-2` are the other way round: only `off` works.
- Google marks the field that carries the schema as old. It may stop working one day. If it does, leave `schema` out.
- Google Cloud's Vertex AI has another address and another kind of key. It is not built in.

## xAI

Its models are called Grok. Key: `XAI_API_KEY`, from <https://console.x.ai>

<!-- prices xai -->

| Model          | Input, 2026-12-29 | Output | Long input                       |
| -------------- | ----------------- | ------ | -------------------------------- |
| `xai:grok-4.3` | $1.25             | $2.5   | $2.5 and $5, over 200,000 tokens |
| `xai:grok-4.7` | $2                | $6     | $4 and $12, over 200,000 tokens  |

<!-- end -->

- **Thinking is not counted in `maxTokens`.** An answer can cost more than the tool sets aside, so your money limit can be
  passed. `"thinking": "off"` prevents that, where the model has it.
- xAI says what each answer cost. The tool uses that, and not the price list.

## Mistral

Key: `MISTRAL_API_KEY`, from <https://console.mistral.ai>

<!-- prices mistral -->

| Model                     | Input, 2026-12-29 | Output | Long input |
| ------------------------- | ----------------- | ------ | ---------- |
| `mistral:mistral-5-nano`  | $0.105            | $0.3   | the same   |
| `mistral:mistral-large-4` | $0.7              | $2.1   | the same   |

<!-- end -->

- Mistral doesn't say when a model refuses. A refusal is then counted as a wrong answer, or as one that is not JSON.
- We don't know which parts of a schema it refuses.

## DeepSeek

Key: `DEEPSEEK_API_KEY`, from <https://platform.deepseek.com/api_keys>

<!-- prices deepseek -->

| Model                      | Input, 2026-12-29 | Output | Long input |
| -------------------------- | ----------------- | ------ | ---------- |
| `deepseek:deepseek-flash`  | $0.3              | $1.2   | the same   |
| `deepseek:deepseek-v4-pro` | $1.32             | $3.96  | the same   |

<!-- end -->

- It can't take a schema here. The tool adds the schema to your instructions, and the model may still not follow it.
- It thinks unless you say `"thinking": "off"`. There is no `medium`.

## Groq

Groq runs open models of other companies. Its model names have a `/` in them. Key: `GROQ_API_KEY`, from
<https://console.groq.com/keys>

<!-- prices groq -->

| Model                      | Input, 2026-12-29 | Output | Long input |
| -------------------------- | ----------------- | ------ | ---------- |
| `groq:openai/gpt-oss-20b`  | $0.17             | $0.36  | the same   |
| `groq:openai/gpt-oss-120b` | $0.33             | $0.71  | the same   |

<!-- end -->

- Only some models can take a schema. For the others, leave `schema` out.
- When a model writes bad JSON, Groq gives an error and no answer. The tool counts it as "not JSON". What it cost is then
  unknown, and a model with an unknown cost can't be named the cheapest.

## OpenRouter

One key for the models of most companies. The name is the company, a `/` and the model. Key: `OPENROUTER_API_KEY`, from
<https://openrouter.ai/keys>

<!-- prices openrouter -->

| Model                                   | Input, 2026-12-29 | Output | Long input |
| --------------------------------------- | ----------------- | ------ | ---------- |
| `openrouter:deepseek/deepseek-v4-flash` | $0.09             | $0.18  | the same   |
| `openrouter:google/gemini-4-hydrogen`   | $1.5              | $7.5   | the same   |

<!-- end -->

- Your text goes to OpenRouter, and from there to a company that runs the model.
- If the job has a `schema` or a `thinking` level, only companies that can do it are asked. If there is none, you get an error.
- OpenRouter says what each answer cost, and the tool uses that. If you have put a key of another company in OpenRouter, the
  cost is unknown.

## Ollama

Runs open models on your own computer, with no key and no cost. Your text stays there. Install it from <https://ollama.com>,
start it, and get a model:

```sh
ollama pull llama3.2
```

Then name it in the job. Any model you have pulled works:

```json part
{ "models": ["ollama:llama3.2"] }
```

- It is counted as free, so it is the cheapest whenever it passes. The price of the computer and its power is not counted.
- Models on your own computer can be slow. If answers take more than two minutes, allow more time:

```sh
npx cheapest-that-passes job.json --timeout 600
```

- The tool looks for Ollama at `http://localhost:11434`. For another address, use [one line](add-a-model.md#one-line), with a
  price of 0.

## Another company

Most others copy OpenAI's format and need [one line](add-a-model.md#one-line). For the rest there is
[a class](add-a-model.md#a-class).
