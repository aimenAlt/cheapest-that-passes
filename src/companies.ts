/** The companies the tool knows, and how to find the one a model name means. */
import { checkKeyName, checkUrl } from './address.ts';
import { CallError, SetupError } from './errors.ts';
import { Provider } from './provider.ts';
import { didYouMean } from './spelling.ts';
import type {
  AskFunction,
  Compatible,
  Ending,
  Json,
  JsonObject,
  ProviderLike,
  Question,
  Reply,
  Thinking,
} from './types.ts';

type Request = { path: string; body: JsonObject };

/** The instructions. Some companies refuse to give JSON when these don't mention it. */
const words = (q: Question) =>
  q.want === 'text' ? q.instructions : `${q.instructions}\n\nAnswer with JSON only.`;

/** A count the company gave, or undefined. */
const count = (n: unknown) => (typeof n === 'number' ? n : undefined);

/** Unknown stays unknown: only the parts after the first may be missing. */
const add = (first: unknown, ...rest: unknown[]) =>
  count(first) === undefined
    ? undefined
    : [first, ...rest].reduce<number>((sum, n) => sum + (count(n) ?? 0), 0);

/** Most companies call it an effort, and call "off" none. */
const effort = (level: Thinking): JsonObject => ({
  reasoning_effort: level === 'off' ? 'none' : level,
});

/** The names of the settings that hold the longest answer. */
type LimitName = 'max_tokens' | 'max_completion_tokens';

/** OpenAI's chat format, which many companies copy. */
export class OpenAICompatible extends Provider {
  url = '';
  takesSchema = true;
  keyHeader = '';
  limitName: LimitName = 'max_tokens';
  constructor(options?: Compatible) {
    super();
    if (!options) return;
    this.url = options.url;
    if (options.key) this.key = options.key;
    if (options.keyHeader) this.keyHeader = options.keyHeader;
    if (options.schema === false) this.takesSchema = false;
  }
  override headers(key: string): Record<string, string> {
    return this.keyHeader ? { [this.keyHeader]: key } : super.headers(key);
  }
  /** How this company is told to think more or less. Copies of the format differ, so none is assumed. */
  think(level: Thinking, _model: string): JsonObject {
    throw new SetupError(
      `"thinking" isn't known for this provider. Take "thinking": "${level}" out and use "settings" with its own words, often { "reasoning_effort": "low" }`,
    );
  }
  request(q: Question): Request {
    const format: JsonObject =
      q.schema && this.takesSchema
        ? { type: 'json_schema', json_schema: { name: 'answer', schema: q.schema } }
        : { type: 'json_object' };
    return {
      path: '/chat/completions',
      body: {
        model: q.model,
        [this.limitName]: q.maxTokens,
        messages: [
          { role: 'system', content: words(q) },
          { role: 'user', content: q.input },
        ],
        ...(q.want === 'json' && { response_format: format }),
        ...(q.thinking && this.think(q.thinking, q.model)),
      },
    };
  }
  // deno-lint-ignore no-explicit-any
  read(r: any): Reply {
    const choice = r.choices?.[0];
    const { content, refusal } = choice?.message ?? {};
    const endings: Record<string, Ending> = {
      stop: 'done',
      length: 'cut off',
      model_length: 'cut off',
      content_filter: 'refused',
    };
    const broken = r.error ?? choice?.error;
    if (broken || ['error', 'insufficient_system_resource'].includes(choice?.finish_reason))
      throw new CallError(
        'server',
        `The company broke off half-way: ${broken?.message ?? choice?.finish_reason}. Run it again`,
        { mayCost: true },
      );
    const usage = r.usage ?? {};
    const written = count(usage.completion_tokens);
    // Some leave thinking out of completion_tokens, but not out of the total.
    const rest = (count(usage.total_tokens) ?? 0) - (count(usage.prompt_tokens) ?? Infinity);
    return {
      text: refusal || textOf(content),
      ending: refusal ? 'refused' : (endings[choice?.finish_reason] ?? 'failed'),
      inputTokens: count(usage.prompt_tokens),
      outputTokens: written === undefined ? undefined : Math.max(written, rest),
    };
  }
}

/** The answer in blocks of text and thinking, or in one piece. */
function textOf(content: unknown): string {
  if (!Array.isArray(content)) return typeof content === 'string' ? content : '';
  return content.map((b) => (b.type === 'text' ? (b.text ?? '') : '')).join('');
}

/** What OpenAI can promise to follow to the letter. It refuses a promise for anything else. */
function strict(schema: Json): boolean {
  if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) return false;
  const known = 'type properties required additionalProperties items enum description title';
  if (!Object.keys(schema).every((k) => known.split(' ').includes(k))) return false;
  const { properties, required, additionalProperties, items, type } = schema;
  const types = [type].flat();
  if (type === undefined || (types.includes('array') && !items)) return false;
  if (items !== undefined && !strict(items)) return false;
  if (properties === undefined && !types.includes('object')) return true;
  const fields = Object.entries((properties ?? {}) as JsonObject);
  return (
    additionalProperties === false &&
    Array.isArray(required) &&
    fields.every(([name, field]) => required.includes(name) && strict(field))
  );
}

export class OpenAI extends OpenAICompatible {
  override url = 'https://api.openai.com/v1';
  override key = 'OPENAI_API_KEY';
  override limitName: LimitName = 'max_completion_tokens'; // Newer models refuse the older name.
  override think(level: Thinking): JsonObject {
    return effort(level);
  }
  override request(q: Question): Request {
    const { path, body } = super.request(q);
    const format = body.response_format as JsonObject | undefined;
    if (q.schema?.type === 'object' && strict(q.schema) && format)
      format.json_schema = { ...(format.json_schema as JsonObject), strict: true };
    return { path, body: { ...body, store: false } };
  }
}

export class XAI extends OpenAICompatible {
  override url = 'https://api.x.ai/v1';
  override key = 'XAI_API_KEY';
  override limitName: LimitName = 'max_completion_tokens';
  override thinksPastLimit = true;
  override think(level: Thinking): JsonObject {
    return effort(level);
  }
  // deno-lint-ignore no-explicit-any
  override read(r: any): Reply {
    const ticks = count(r.usage?.cost_in_usd_ticks);
    return { ...super.read(r), dollars: ticks === undefined ? undefined : ticks / 1e10 };
  }
}

export class Mistral extends OpenAICompatible {
  override url = 'https://api.mistral.ai/v1';
  override key = 'MISTRAL_API_KEY';
  override think(level: Thinking): JsonObject {
    return effort(level);
  }
}

export class DeepSeek extends OpenAICompatible {
  override url = 'https://api.deepseek.com';
  override key = 'DEEPSEEK_API_KEY';
  // Its chat takes "some JSON", not a schema.
  override takesSchema = false;
  override think(level: Thinking): JsonObject {
    if (level === 'off') return { thinking: { type: 'disabled' } };
    if (level === 'medium')
      throw new SetupError('DeepSeek has no "thinking": "medium". Use "off", "low" or "high"');
    return { thinking: { type: 'enabled' }, reasoning_effort: level };
  }
}

export class Groq extends OpenAICompatible {
  override url = 'https://api.groq.com/openai/v1';
  override key = 'GROQ_API_KEY';
  override limitName: LimitName = 'max_completion_tokens';
  override think(level: Thinking): JsonObject {
    return effort(level);
  }
}

export class OpenRouter extends OpenAICompatible {
  override url = 'https://openrouter.ai/api/v1';
  override key = 'OPENROUTER_API_KEY';
  override think(level: Thinking): JsonObject {
    return effort(level);
  }
  override request(q: Question): Request {
    const { path, body } = super.request(q);
    // Without this it may pick a company that quietly ignores the schema or the thinking.
    const provider = { require_parameters: true };
    return { path, body: { ...body, ...((q.schema || q.thinking) && { provider }) } };
  }
  // deno-lint-ignore no-explicit-any
  override read(r: any): Reply {
    // With your own key for the company behind it, `cost` leaves out what that company charges.
    const { cost, is_byok } = r.usage ?? {};
    return { ...super.read(r), dollars: is_byok ? undefined : count(cost) };
  }
}

export class Ollama extends OpenAICompatible {
  override url = 'http://localhost:11434/v1';
  override think(level: Thinking): JsonObject {
    return effort(level);
  }
}

export class Anthropic extends Provider {
  url = 'https://api.anthropic.com/v1';
  override key = 'ANTHROPIC_API_KEY';
  override headers(key: string): Record<string, string> {
    return { 'x-api-key': key, 'anthropic-version': '2023-06-01' };
  }
  request(q: Question): Request {
    const level = q.thinking;
    // One model has its own word for not thinking first.
    const off = q.model.startsWith('claude-sonnet-5-5') ? 'between_tools' : 'disabled';
    const output: JsonObject = {
      ...(q.schema && { format: { type: 'json_schema', schema: q.schema } }),
      ...(level && level !== 'off' && { effort: level }),
    };
    return {
      path: '/messages',
      body: {
        model: q.model,
        max_tokens: q.maxTokens,
        system: words(q),
        messages: [{ role: 'user', content: q.input }],
        ...(level && { thinking: { type: level === 'off' ? off : 'adaptive' } }),
        ...(Object.keys(output).length && { output_config: output }),
      },
    };
  }
  // deno-lint-ignore no-explicit-any
  read(r: any): Reply {
    const usage = r.usage ?? {};
    const endings: Record<string, Ending> = {
      end_turn: 'done',
      stop_sequence: 'done',
      schema_enforcement_failed: 'done', // The model's fault, so what it wrote is judged.
      max_tokens: 'cut off',
      model_context_window_exceeded: 'cut off',
      refusal: 'refused',
    };
    return {
      text: textOf(r.content),
      ending: endings[r.stop_reason] ?? 'failed',
      // It counts what was cached apart, and thinking inside output_tokens.
      inputTokens: add(
        usage.input_tokens,
        usage.cache_read_input_tokens,
        usage.cache_creation_input_tokens,
      ),
      outputTokens: count(usage.output_tokens),
    };
  }
}

export class Google extends Provider {
  url = 'https://generativelanguage.googleapis.com/v1beta';
  override key = 'GEMINI_API_KEY';
  override headers(key: string): Record<string, string> {
    return { 'x-goog-api-key': key };
  }
  think(level: Thinking, model: string): JsonObject {
    const older = /^gemini-[12]\b/.test(model);
    if (older && level !== 'off')
      throw new SetupError(
        `${model} takes a number of tokens to think with, not a level. Use "thinking": "off", or "settings": { "generationConfig": { "thinkingConfig": { "thinkingBudget": 1024 } } }`,
      );
    if (!older && level === 'off')
      throw new SetupError(
        `${model} can't stop thinking altogether. Use "thinking": "low", or for the least there is "settings": { "generationConfig": { "thinkingConfig": { "thinkingLevel": "MINIMAL" } } }`,
      );
    return older ? { thinkingBudget: 0 } : { thinkingLevel: level.toUpperCase() };
  }
  request(q: Question): Request {
    return {
      path: `/models/${encodeURIComponent(q.model)}:generateContent`,
      body: {
        systemInstruction: { parts: [{ text: words(q) }] },
        contents: [{ role: 'user', parts: [{ text: q.input }] }],
        generationConfig: {
          maxOutputTokens: q.maxTokens,
          ...(q.want === 'json' && { responseMimeType: 'application/json' }),
          ...(q.schema && { responseJsonSchema: q.schema }),
          ...(q.thinking && { thinkingConfig: this.think(q.thinking, q.model) }),
        },
      },
    };
  }
  // deno-lint-ignore no-explicit-any
  read(r: any): Reply {
    const candidate = r.candidates?.[0];
    const usage = r.usageMetadata ?? {};
    const endings: Record<string, Ending> = {
      STOP: 'done',
      MAX_TOKENS: 'cut off',
      CONTINUATION: 'cut off',
      SAFETY: 'refused',
      RECITATION: 'refused',
      BLOCKLIST: 'refused',
      PROHIBITED_CONTENT: 'refused',
      SPII: 'refused',
      MODEL_ARMOR: 'refused',
      ESCALATION: 'refused',
    };
    const parts: { text?: string; thought?: boolean }[] = candidate?.content?.parts ?? [];
    const text = parts.map((p) => (p.thought ? '' : (p.text ?? ''))).join('');
    // It counts thinking apart, and leaves out a count of 0: all thinking and no answer.
    const { candidatesTokenCount: answer, thoughtsTokenCount: thoughts } = usage;
    const { promptTokenCount: read, totalTokenCount: total } = usage;
    const blocked = Boolean(r.promptFeedback?.blockReason);
    const written = answer === undefined && !text ? count(thoughts) : add(answer, thoughts);
    return {
      text,
      ending: blocked ? 'refused' : (endings[candidate?.finishReason] ?? 'failed'),
      inputTokens: count(read),
      // A blocked question whose total is what was read cost nothing more.
      outputTokens:
        written ?? (blocked && count(total) !== undefined && total === read ? 0 : undefined),
    };
  }
}

export interface Company {
  /** As people know it: "Google (Gemini)". */
  title: string;
  provider: Provider;
  /** The page where a key is made. Missing when none is needed. */
  keyPage?: string;
}

/** Built in, by the name written before the colon. */
export const COMPANIES: Record<string, Company> = {
  openai: {
    title: 'OpenAI',
    provider: new OpenAI(),
    keyPage: 'https://platform.openai.com/api-keys',
  },
  anthropic: {
    title: 'Anthropic (Claude)',
    provider: new Anthropic(),
    keyPage: 'https://platform.claude.com/keys/api-keys',
  },
  google: {
    title: 'Google (Gemini)',
    provider: new Google(),
    keyPage: 'https://aistudio.google.com/apikey',
  },
  xai: { title: 'xAI (Grok)', provider: new XAI(), keyPage: 'https://console.x.ai' },
  mistral: { title: 'Mistral', provider: new Mistral(), keyPage: 'https://console.mistral.ai' },
  deepseek: {
    title: 'DeepSeek',
    provider: new DeepSeek(),
    keyPage: 'https://platform.deepseek.com/api_keys',
  },
  groq: { title: 'Groq', provider: new Groq(), keyPage: 'https://console.groq.com/keys' },
  openrouter: {
    title: 'OpenRouter',
    provider: new OpenRouter(),
    keyPage: 'https://openrouter.ai/keys',
  },
  ollama: { title: 'Ollama on your own computer', provider: new Ollama() },
};

/** The built-in company a provider belongs to, by its key or by itself. */
export const companyOf = (provider: Pick<Provider, 'key'>): Company | undefined =>
  Object.values(COMPANIES).find(
    (c) => c.provider === provider || (provider.key && c.provider.key === provider.key),
  );

/** Your OpenAI key goes to OpenAI only, also when a job file from a stranger says otherwise. */
export function checkHome(provider: Pick<Provider, 'key' | 'url'>): void {
  const home = provider.key ? companyOf(provider) : undefined;
  if (!home) return;
  const host = new URL(checkUrl(provider.url)).host;
  const own = new URL(home.provider.url).host;
  // A company's own regions, such as eu.api.openai.com, are home too.
  if (host !== own && !host.endsWith(`.${own}`))
    throw new SetupError(
      `${provider.key} is only sent to ${home.title}. Put the key for ${host} in a variable with another name`,
    );
}

/** Finds who answers "company:model", among the built-in companies and the job's own. */
export function findProvider(
  model: string,
  own: Record<string, ProviderLike> = {},
): { company: string; id: string; provider: Provider | AskFunction } {
  for (const name of Object.keys(own)) {
    if (!/^[a-z\d][\w.-]*$/i.test(name))
      throw new SetupError(
        `The provider name ${JSON.stringify(name)} should have only letters a to z, digits, and . _ or -`,
      );
    if (Object.hasOwn(COMPANIES, name.toLowerCase()))
      throw new SetupError(`"${name}" is already built in. Give your provider another name.`);
  }
  const names = [...Object.keys(COMPANIES), ...Object.keys(own)];
  const at = typeof model === 'string' ? model.indexOf(':') : -1;
  const company = at < 0 ? '' : model.slice(0, at);
  if (!names.includes(company) || at === model.length - 1)
    throw new SetupError(
      `"${model}" should be company:model.${company && !names.includes(company) ? didYouMean(company, names) : ''} Companies: ${names.join(', ')}`,
    );
  if (!/^[\x21-\x7e]+$/.test(model))
    throw new SetupError(
      `The model ${JSON.stringify(model)} has a space or an odd letter in its name`,
    );
  const provider = Object.hasOwn(own, company)
    ? toProvider(own[company]!, company)
    : COMPANIES[company]!.provider;
  return { company, id: model.slice(at + 1), provider };
}

const SETTINGS = ['url', 'key', 'keyHeader', 'schema'];

/** By shape and not instanceof: a class may come with its own copy of this package. */
export function toProvider(like: ProviderLike, name = 'your provider'): Provider | AskFunction {
  if (typeof like === 'function') {
    if (/^class\b/.test(Function.prototype.toString.call(like)))
      throw new SetupError(`"${name}" is a class. Write "new" in front of it`);
    return like;
  }
  if (typeof like !== 'object' || like === null)
    throw new SetupError(`"${name}" should be { url, key }, a class of your own, or a function`);
  if (!('request' in like)) {
    // Says only the name of a wrong setting: its value may be a key.
    const wrong = Object.keys(like).find((k) => !SETTINGS.includes(k));
    if (wrong)
      throw new SetupError(
        `"${wrong}" is not a setting of a provider. "${name}" can have ${SETTINGS.join(', ')}`,
      );
    if (like.keyHeader !== undefined && !/^[\w-]+$/.test(like.keyHeader))
      throw new SetupError(
        `"keyHeader" of "${name}" should be the name of a header, such as "api-key"`,
      );
  } else
    for (const method of ['request', 'read', 'headers'] as const)
      if (typeof like[method] !== 'function')
        throw new SetupError(
          `"${name}" should have ${method}() as a function. Write a class that extends Provider, in a job.ts`,
        );
  checkUrl(like.url);
  checkKeyName(like.key);
  checkHome(like);
  return 'request' in like ? like : new OpenAICompatible(like);
}
