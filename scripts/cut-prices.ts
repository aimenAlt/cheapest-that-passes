/** Cuts LiteLLM's public price file down to the models this tool can ask. */
import type { Price } from '../src/types.ts';

/** Their name for a company, then ours. Ollama is left out: your own computer sends no bill. */
const COMPANIES: Record<string, string> = {
  openai: 'openai',
  anthropic: 'anthropic',
  gemini: 'google',
  xai: 'xai',
  mistral: 'mistral',
  deepseek: 'deepseek',
  groq: 'groq',
  openrouter: 'openrouter',
};
/** These are in the list as chat models, but don't sort text into JSON. */
const OTHER_JOBS =
  /^ft:|audio|voxtral|lyria|tts|guard|search|computer-use|deep-research|robotics|code-fim/;

type Costs = Record<string, unknown> & {
  litellm_provider?: string;
  mode?: string;
  deprecation_date?: string;
  supported_endpoints?: string[];
  scheduled_pricing?: Record<string, unknown>[];
};

/** `today` is "2027-01-31". */
export function cut(
  list: Record<string, Costs>,
  today: string,
): Record<string, Record<string, Price>> {
  const out = Object.fromEntries(
    Object.values(COMPANIES).map((c): [string, Record<string, Price>] => [c, {}]),
  );
  for (const [name, costs] of Object.entries(list)) {
    const company = COMPANIES[costs.litellm_provider ?? ''];
    const ends = costs.supported_endpoints;
    if (!company || costs.mode !== 'chat' || OTHER_JOBS.test(name)) continue;
    if (ends && !ends.includes('/v1/chat/completions')) continue;
    if (costs.deprecation_date && costs.deprecation_date <= today) continue;
    const price = priceFrom(costs);
    const id = name.startsWith(`${costs.litellm_provider}/`)
      ? name.slice(name.indexOf('/') + 1)
      : name;
    // Free in the list means a trial or an unknown price. Neither may win as "free".
    if (price && price.input > 0 && price.output > 0) out[company]![id] = price;
  }
  for (const [company, models] of Object.entries(out)) {
    if (!Object.keys(models).length) throw new Error(`No model left for ${company}`);
    out[company] = Object.fromEntries(
      Object.entries(models).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    );
  }
  return out;
}

function priceFrom(costs: Costs): Price | undefined {
  // A price change that is already announced counts now if it is dearer, so that the limit holds.
  const all = [costs, ...(costs.scheduled_pricing ?? [])];
  const dearest = (...names: string[]) => {
    const found = all.flatMap((c) => names.map((n) => c[n])).filter((n) => typeof n === 'number');
    return found.length ? Number((Math.max(...found) * 1e6).toPrecision(8)) : undefined;
  };
  const input = dearest('input_cost_per_token');
  const output = dearest('output_cost_per_token', 'output_cost_per_reasoning_token');
  if (input === undefined || output === undefined) return undefined;
  const steps = Object.keys(costs).flatMap(
    (k) => /^input_cost_per_token_above_(\d+)k_tokens$/.exec(k)?.[1] ?? [],
  );
  if (steps.length > 1) throw new Error(`More than one price step: ${steps.join(', ')}`);
  const [step] = steps;
  if (!step) return { input, output };
  return {
    input,
    output,
    over: {
      tokens: Number(step) * 1000,
      input: dearest(`input_cost_per_token_above_${step}k_tokens`) ?? input,
      output: dearest(`output_cost_per_token_above_${step}k_tokens`) ?? output,
    },
  };
}
