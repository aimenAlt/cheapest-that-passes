/** What calls cost, and a limit that holds. */
import type { Json, JsonObject, Price, ReadyModel, Reply } from './types.ts';

/** Dollars for one call. The higher price step counts for the whole call. */
export function dollars(price: Price, inputTokens: number, outputTokens: number): number {
  const step = price.over && inputTokens > price.over.tokens ? price.over : price;
  return (inputTokens * step.input + outputTokens * step.output) / 1e6;
}

/** The price to count with. 0 is believed only for your own computer or code. */
export const priceFor = ({ price, own }: ReadyModel): Price | undefined =>
  price && (own || price.input > 0 || price.output > 0) ? price : undefined;

const isAmount = (n: unknown): n is number => Number.isFinite(n) && (n as number) >= 0;

/** What an answer cost, or undefined when it isn't known. Only your own computer or code is free. */
export function costOf(model: ReadyModel, reply: Reply): number | undefined {
  const { dollars: said, inputTokens, outputTokens } = reply;
  const price = priceFor(model);
  let cost: number | undefined;
  if (said !== undefined) cost = said;
  else if (price && isAmount(inputTokens) && isAmount(outputTokens))
    cost = dollars(price, inputTokens, outputTokens);
  return isAmount(cost) && (cost > 0 || model.own) ? cost : undefined;
}

/** The most a call can cost: a token is at least one byte, and the answer has a limit. */
export function atMost(price: Price, body: string, maxTokens: number): number {
  // The 1000 is for what companies add themselves, such as the words that ask for JSON.
  const tokens = new TextEncoder().encode(body).length + 1000;
  return Math.max(
    dollars(price, tokens, maxTokens),
    dollars({ input: price.input, output: price.output }, tokens, maxTokens),
  );
}

/**
 * The longest answer a request allows. A job's "settings" can raise it, or ask for several answers at
 * once.
 */
export function longest(body: Json, maxTokens: number): number {
  let tokens = maxTokens;
  let answers = 1;
  const look = (value: Json) => {
    if (typeof value !== 'object' || value === null) return;
    for (const [name, v] of Object.entries(value)) {
      if (typeof v === 'object') look(v);
      // Some companies also take a number that is written as text.
      const n = Number(v);
      if (/tokens|budget/i.test(name) && n) tokens = Math.max(tokens, n);
      else if (/^(n|best_of|candidate_?count)$/i.test(name) && n) answers = Math.max(answers, n);
    }
  };
  look(body);
  return tokens * answers;
}

/** Whether settings hold an answer limit in the company's own words. */
export const hasLimit = (value: Json | undefined): boolean =>
  typeof value === 'object' &&
  value !== null &&
  Object.entries(value).some(([name, v]) =>
    typeof v === 'object' ? hasLimit(v) : /max.*tokens/i.test(name) && Number(v) > 0,
  );

/** Settings that a company charges more or less for. The price list doesn't know them. */
const DEARER = /^(service_?tier|speed|tools|plugins|web_search_options|search_parameters)$/i;
export const changesPrice = (settings: JsonObject): string | undefined =>
  Object.keys(settings).find((name) => DEARER.test(name));

/** An amount to show, rounded up. */
export const upTo = (amount: number): string => `$${(Math.ceil(amount * 100) / 100).toFixed(2)}`;

/** Sets money aside before each call, so that calls under way can't break the limit. */
export class Budget {
  readonly limit: number;
  /** Spent or set aside. */
  used = 0;
  #underWay = 0;
  #waiting: (() => void)[] = [];
  constructor(limit: number) {
    this.limit = limit;
  }
  /**
   * Sets the most a call can cost aside. When there isn't enough, it waits for calls under way to
   * give back what they didn't use. When it is the last that fits, it goes alone, so that a
   * company that charges too much can do so only once. False when nothing is under way and it still
   * doesn't fit.
   */
  async take(most: number): Promise<boolean> {
    const last = () => this.#underWay > 0 && this.used + 2 * most > this.limit;
    while (this.used + most > this.limit || last()) {
      if (!this.#underWay) return false;
      await new Promise<void>((resolve) => void this.#waiting.push(resolve));
    }
    this.used += most;
    this.#underWay++;
    return true;
  }
  /** Ends a call. `cost` is `most` for one that may still be charged. */
  settle(most: number, cost: number): void {
    this.used += cost - most;
    this.#underWay--;
    for (const wake of this.#waiting.splice(0)) wake();
  }
}
