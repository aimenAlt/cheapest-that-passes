/** Writes the starter models and their prices into docs/companies.md. Run by "npm run prices". */
import { readFileSync, writeFileSync } from 'node:fs';

import { STARTERS } from '../src/init.ts';
import { priceOf, PRICES_DATE } from '../src/prices.ts';
import { table } from '../src/table.ts';

const PAGE = new URL('../docs/companies.md', import.meta.url);

function pricesOf(company: string): string {
  const rows = STARTERS[company]!.map((id) => {
    const { input, output, over } = priceOf(company, id)!;
    const long = over
      ? `$${over.input} and $${over.output}, over ${over.tokens.toLocaleString('en')} tokens`
      : 'the same';
    return [`\`${company}:${id}\``, `$${input}`, `$${output}`, long];
  });
  return table([['Model', `Input, ${PRICES_DATE}`, 'Output', 'Long input'], ...rows]);
}

/** The page with today's prices between its marks. */
export const withPrices = (page: string): string =>
  page.replace(
    /(<!-- prices (\w+) -->\n)[^]*?(<!-- end -->)/g,
    (_, start: string, company: string, end: string) => `${start}\n${pricesOf(company)}\n\n${end}`,
  );

if (process.argv[1]?.endsWith('company-prices.ts'))
  writeFileSync(PAGE, withPrices(readFileSync(PAGE, 'utf8')));
