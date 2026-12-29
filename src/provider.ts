import type { JsonObject, Question, Reply } from './types.ts';

/** The base class. Say where to send, what to send and how to read. The tool does the rest. */
export abstract class Provider {
  /** Where requests go: https, or http on this computer. */
  abstract url: string;
  /** The NAME of the environment variable that holds the key. Leave it out if none is needed. */
  key?: string;
  /**
   * True when the company doesn't count thinking in `maxTokens`. An answer can then cost more than
   * its longest length says, so the money limit can't fully hold.
   */
  thinksPastLimit?: boolean;
  /**
   * The body to send, and the path after `url`. The same question must always give the same request.
   * Use `question.thinking` if the company can do it, and throw a SetupError for a level it can't.
   */
  abstract request(question: Question): { path: string; body: JsonObject };
  /**
   * The answer in the company's reply. When the company says that it broke down half-way, throw a
   * CallError of fault 'server': the question is then asked again.
   */
  // deno-lint-ignore no-explicit-any
  abstract read(reply: any): Reply;
  /** How the key is sent. */
  headers(key: string): Record<string, string> {
    return { authorization: `Bearer ${key}` };
  }
}
