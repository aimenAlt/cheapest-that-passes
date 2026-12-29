/** Lists the models whose price is known. */
import { COMPANIES } from './companies.ts';
import { readEnv } from './env.ts';
import { SetupError } from './errors.ts';
import { PRICE_LIST, PRICES_DATE } from './price-list.ts';
import { table, wrap } from './table.ts';
import type { Env, Price } from './types.ts';

const both = (p: Pick<Price, 'input' | 'output'>) => `$${p.input} / $${p.output}`;

/** Every model whose name holds `search`, cheapest first in each company. */
export function models(search: string, from: Env, width?: number): string {
  const keys = Object.values(COMPANIES).flatMap((c) => c.provider.key ?? []);
  const env = readEnv('.', keys, from);
  const parts = Object.entries(COMPANIES).flatMap(([company, { title, provider, keyPage }]) => {
    const found = Object.entries(PRICE_LIST[company] ?? {})
      .map(([id, price]) => ({ name: `${company}:${id}`, price }))
      .filter((m) => m.name.includes(search.toLowerCase()))
      .sort((a, b) => a.price.input + a.price.output - b.price.input - b.price.output);
    if (!provider.key)
      return `${company}:`.includes(search.toLowerCase())
        ? [`${title}\nFree, no key. Write "${company}:" and the model's name.`]
        : [];
    if (!found.length) return [];
    const key = env[provider.key] ? `${provider.key} is set.` : `Needs ${provider.key}: ${keyPage}`;
    const long = found.some((m) => m.price.over);
    const rows = found.map(({ name, price }) => [
      name,
      both(price),
      ...(long
        ? [price.over ? `${both(price.over)} over ${price.over.tokens / 1000}k tokens` : '-']
        : []),
    ]);
    return [
      `${title}\n${wrap(key, width)}\n\n${table([['Model', 'In / out', ...(long ? ['Long input'] : [])], ...rows], width)}`,
    ];
  });
  if (!parts.length)
    throw new SetupError(
      `No model in the price list has "${search}" in its name. Companies: ${Object.keys(COMPANIES).join(', ')}.\n` +
        'A newer model works too. Give it its price in the job:\n' +
        '{ "model": "company:model", "price": { "input": 1, "output": 5 } }',
    );
  const about =
    `Dollars per million tokens, read on ${PRICES_DATE} from LiteLLM's public price list. ` +
    "Prices change, so look at the company's own page before you spend much. " +
    'A model that is not here works too, if you give it a "price" in the job.';
  return [...parts, wrap(about, width)].join('\n\n');
}
