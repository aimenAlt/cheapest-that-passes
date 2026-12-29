import { PRICE_LIST } from './price-list.ts';
import type { Price } from './types.ts';

export { PRICES_DATE } from './price-list.ts';

/** The models of a company in that list. */
export const namesOf = (company: string): string[] => Object.keys(PRICE_LIST[company] ?? {});

/** The price in the list that comes with the tool, or undefined. Never a guess from a similar name. */
export const priceOf = (company: string, id: string): Price | undefined =>
  Object.hasOwn(PRICE_LIST, company) && Object.hasOwn(PRICE_LIST[company]!, id)
    ? PRICE_LIST[company]![id]
    : undefined;
