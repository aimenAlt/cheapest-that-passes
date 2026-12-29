/**
 * Writes src/price-list.ts from LiteLLM's public price file: `npm run prices`.
 * Look through the difference before you commit it.
 */
import { writeFileSync } from 'node:fs';

import { cut } from './cut-prices.ts';

const FROM = 'https://raw.githubusercontent.com/BerriAI/litellm/main';

async function read(file: string): Promise<string> {
  const response = await fetch(`${FROM}/${file}`);
  if (!response.ok) throw new Error(`${response.status} for ${FROM}/${file}`);
  return response.text();
}

const today = new Date().toISOString().slice(0, 10);
const list = cut(JSON.parse(await read('model_prices_and_context_window.json')), today);
const licence = await read('LICENSE');
const notice = licence.slice(licence.indexOf('MIT License')).trim();
if (!notice.startsWith('MIT License')) throw new Error('Their licence has changed. Read it first.');

const quote = (s: string) => `'${s}'`;
const name = (s: string) => (/^[a-z]\w*$/.test(s) ? s : quote(s));
const lines = Object.entries(list).flatMap(([company, models]) => [
  `  ${company}: {`,
  ...Object.entries(models).map(([id, { input, output, over }]) => {
    const step = over
      ? `, over: { tokens: ${over.tokens}, input: ${over.input}, output: ${over.output} }`
      : '';
    return `    ${name(id)}: { input: ${input}, output: ${output}${step} },`;
  }),
  '  },',
]);
writeFileSync(
  new URL('../src/price-list.ts', import.meta.url),
  `/** Dollars per million tokens. Written by scripts/prices.ts, not by hand. */
import type { Price } from './types.ts';

// Below the import, or the compiler drops it from the published file.
/*!
 * The prices come from LiteLLM, https://github.com/BerriAI/litellm, under this licence:
 *
${notice
  .split('\n')
  .map((l) => ` * ${l}`.trimEnd())
  .join('\n')}
 */

/** The day the prices were read. */
export const PRICES_DATE = '${today}';
/** By company, then by the company's own name for the model. */
// prettier-ignore
export const PRICE_LIST: Record<string, Record<string, Price>> = {
${lines.join('\n')}
};
`,
);
console.log(
  Object.entries(list)
    .map(([c, m]) => `${c}: ${Object.keys(m).length} models`)
    .join('\n'),
);
