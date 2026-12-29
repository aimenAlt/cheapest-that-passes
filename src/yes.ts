/** The questions before anything is sent. */
import { createInterface } from 'node:readline/promises';
import type { Readable, Writable } from 'node:stream';

/** True only for "y" or "yes". Anything else is a no, and so is closing the input. */
export async function saysYes(
  input: Readable,
  output: Writable,
  question = 'Go?',
): Promise<boolean> {
  const lines = createInterface({ input, output });
  const closed = new Promise<string>((done) => lines.once('close', () => done('')));
  const answer = await Promise.race([lines.question(`${question} y/N `), closed]);
  lines.close();
  output.write('\n');
  return /^y(es)?$/i.test(answer.trim());
}

/** A key from the environment, and an address that is not built in. */
export interface KeyTrip {
  key: string;
  address: string;
}

/** The trips to addresses that weren't named with --trust. */
export const unknownTrips = (trips: KeyTrip[], trusted: string[]): KeyTrip[] => {
  const known = trusted.map((url) => (URL.canParse(url) ? new URL(url).origin : url));
  return trips.filter(({ address }) => !known.includes(address));
};

/** Asks about each trip by itself: a job from someone else could want your key for its own address. */
export async function mayTravel(
  trips: KeyTrip[],
  trusted: string[],
  input: Readable,
  output: Writable,
): Promise<boolean> {
  for (const { key, address } of unknownTrips(trips, trusted))
    if (
      !(await saysYes(
        input,
        output,
        `${address} is not a built-in company. Send the key in ${key} to ${address}?`,
      ))
    )
      return false;
  return true;
}
