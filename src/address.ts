/** Where a request may go, and what the name of a key may look like. */
import { SetupError } from './errors.ts';

/** Whether an address is on this computer. */
export const isHere = (url: string): boolean =>
  URL.canParse(url) && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);

/** The address without a slash at the end. Never repeats a bad one: it may hold a key. */
export function checkUrl(url: unknown): string {
  const fix = (what: string) =>
    new SetupError(`A provider's url should ${what}, such as https://api.acme.example/v1`);
  if (typeof url !== 'string' || !URL.canParse(url)) throw fix('be a full address');
  const u = new URL(url);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isHere(url)))
    throw fix('start with https:// (http:// is only for this computer)');
  if (u.search || u.hash || u.username || u.password) throw fix('be only an address and a path');
  if (/\/(chat\/completions|responses|messages)\/*$/.test(u.pathname))
    throw fix('stop before the last part, which the tool adds itself');
  return url.replace(/\/+$/, '');
}

/**
 * Whether a variable may hold a key for an AI company. A job can come from a stranger, so it can't
 * ask for other secrets, such as GITHUB_TOKEN.
 */
export const isKeyName = (name: string): boolean =>
  /^[A-Z][A-Z0-9_]*_API_KEY$/.test(name) && name.length <= 60;

/** Also catches a key pasted where its name belongs, and never repeats it. */
export function checkKeyName(name: unknown): void {
  if (name === undefined || (typeof name === 'string' && isKeyName(name))) return;
  throw new SetupError(
    '"key" should be the name of an environment variable that ends in _API_KEY, such as ACME_API_KEY, and not the key itself. No other variable is read, so that a job from someone else can\'t take your other secrets',
  );
}
