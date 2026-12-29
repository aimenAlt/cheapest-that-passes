/** Every shape that more than one file uses. Only types live here. */
import type { Provider } from './provider.ts';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };
/** Environment variables, or a stand-in for them in a test. */
export type Env = Record<string, string | undefined>;

// ---------- one question and its reply ----------

/** How hard a model thinks before it answers: one name for every company. */
export type Thinking = 'off' | 'low' | 'medium' | 'high';

export interface Question {
  /** The company's own name for the model: "big" when the job says "acme:big". */
  model: string;
  instructions: string;
  input: string;
  /** JSON, or plain text such as one label. */
  want: 'json' | 'text';
  /** A JSON Schema the answer should follow. When a class doesn't use it, the tool adds it to the instructions. */
  schema?: JsonObject;
  /** The longest answer allowed, thinking included. */
  maxTokens: number;
  /** Left out: whatever the company does by itself. */
  thinking?: Thinking;
}

export type Ending = 'done' | 'cut off' | 'refused' | 'failed';

export interface Reply {
  text: string;
  /** Required on purpose: a cut-off that looks finished makes a good model look bad. */
  ending: Ending;
  /** Every token read, cached or not. Leave it out when the company doesn't say. Never write 0. */
  inputTokens?: number | undefined;
  /** Every token written, thinking included. Leave it out when unknown. */
  outputTokens?: number | undefined;
  /** What the company says this answer cost, if it does. */
  dollars?: number | undefined;
}

// ---------- who can be asked ----------

/** Anything already in code: your product's own function, an SDK, a set of rules. */
export type AskFunction = (question: Question) => Promise<Reply>;

/** A company that copies OpenAI's chat format needs no class, only this. */
export interface Compatible {
  url: string;
  /** The NAME of the environment variable that holds the key, never the key. */
  key?: string;
  /** The header the key goes in. Default: "authorization", as a Bearer key. */
  keyHeader?: string;
  /** False when it can't take a JSON Schema. The schema is then put in the instructions. */
  schema?: boolean;
}

export type ProviderLike = Provider | Compatible | AskFunction;

/** Dollars per million tokens. */
export interface Price {
  input: number;
  output: number;
  /** The price of the whole call once it reads more than this many tokens. */
  over?: { tokens: number; input: number; output: number };
}

// ---------- the job, as people write it ----------

/** Your own rule. True is right. Text says why it is wrong. */
// `any`, so a rule can reach into your answer without casts.
export type OwnRule = (
  // deno-lint-ignore no-explicit-any
  actual: any,
  // deno-lint-ignore no-explicit-any
  expected: any,
  // deno-lint-ignore no-explicit-any
  all: { input: any; answer: any },
) => boolean | string;

/**
 * How a field counts.
 *
 * - `exact`: the same value. This is the default.
 * - `ignore`: never graded.
 * - `filled`: something is there, whatever it says. Where you expect null, nothing may be there.
 * - `loose`: capitals, extra spaces, quotes around it and end punctuation don't matter, nor does "5"
 *   for 5, or an object or list that came as JSON text.
 * - `time`: the same moment, in any time zone.
 */
export type Rule = 'exact' | 'ignore' | 'filled' | 'loose' | 'time' | OwnRule;

export interface Case {
  /** Text, or any JSON (sent as JSON text). */
  input: Json;
  /** The answer you want. Only what you write is graded. */
  expect: Json;
  /** Its name in reports. Default: its number in the list, from 1. */
  id?: string;
  /** Answers that must be marked wrong. Checked for free, before anything is paid for. */
  wrong?: Json[];
  /** Kept back: scored apart, never shown, and never used to choose fixes. */
  unseen?: boolean;
}

export interface ModelEntry {
  /** "company:model". */
  model: string;
  /** How hard it thinks. The same model with two levels is two rows. */
  thinking?: Thinking;
  /** Anything else, in the company's own words, laid over the request. */
  settings?: JsonObject;
  /** Wins over the price list that comes with the tool. */
  price?: Price;
}

/** A correction in code. It gets its own copy of the answer, and returns it changed or not. */
export interface Fix {
  name: string;
  // deno-lint-ignore no-explicit-any
  apply(answer: any, input: any): Json;
}

export interface Job {
  instructions: string;
  /** The cases, or a JSON file that holds them, from the job file's folder. */
  cases: Case[] | string;
  models: (string | ModelEntry)[];
  /** Companies the tool doesn't know, by the name you use before the colon. */
  providers?: Record<string, ProviderLike>;
  schema?: JsonObject;
  /** How each field counts, as in "items[].title". The closest name wins; "*" is every field. */
  grade?: Record<string, Rule>;
  /** One mistake in these fields and the model doesn't pass. */
  must?: string[];
  /** Objects that may hold nothing you didn't write, and what is inside them. "*" is every object. */
  closed?: string[];
  /** The share of cases a model has to get fully right. Default 0.9. */
  pass?: number;
  /** Times to ask each case. It shows how steady a model is. Default 1. */
  repeat?: number;
  /** The longest answer allowed, thinking included. Default 2000. */
  maxTokens?: number;
  fixes?: Fix[];
}

// ---------- the job, checked and filled in ----------

export interface ReadyCase {
  id: string;
  input: Json;
  /** The input as it is sent: text as it is, anything else as JSON. */
  text: string;
  expect: Json;
  wrong: Json[];
  unseen: boolean;
}

export interface ReadyModel {
  /** Its row in the report. Different for every entry, also for one model with two settings. */
  name: string;
  /** "acme" in "acme:big". */
  company: string;
  /** "big" in "acme:big". */
  id: string;
  provider: Provider | AskFunction;
  thinking?: Thinking;
  settings: JsonObject;
  /** Missing means unknown, never free. */
  price?: Price;
  /** At an address on this computer, or your own function. Only these can have a price of 0. */
  own: boolean;
}

/** What grading needs to know. */
export interface Rules {
  grade: Record<string, Rule>;
  must: string[];
  closed: string[];
}

export interface ReadyJob extends Rules {
  instructions: string;
  want: 'json' | 'text';
  schema?: JsonObject;
  cases: ReadyCase[];
  models: ReadyModel[];
  pass: number;
  repeat: number;
  maxTokens: number;
  fixes: Fix[];
}

// ---------- grading ----------

/** One thing that was graded. */
export interface Check {
  /** The field, the same for every item of a list: "items[].kind". */
  field: string;
  /** Where it is in this answer: "items[1].kind". */
  at: string;
  ok: boolean;
  /** Undefined for something that was added and not expected. */
  expected: Json | undefined;
  /** Undefined when the answer has nothing there. */
  actual: Json | undefined;
  /** Why it is wrong, when the two values don't say it. */
  why?: string;
  /** The setting that would accept it, when only the writing differs. */
  hint?: string;
  /** One of the job's `must` fields. */
  must?: true;
}

// ---------- asking and keeping ----------

/** How the company was given the schema. */
export type SchemaUse = 'sent' | 'in the words';

/** A request, ready to send. It never holds the key. */
export interface Built {
  url: string;
  body: string;
  /** Missing when the job has no schema. */
  schema?: SchemaUse;
  /** The request leaves out `question.maxTokens`, so nobody knows the most it can cost. */
  endless?: true;
}

/** One question for one model. */
export interface Call {
  /** The same for the same request and round, and different for any other. */
  key: string;
  model: ReadyModel;
  case: ReadyCase;
  /** From 0. */
  round: number;
  question: Question;
  /** Missing for a plain function. */
  built?: Built;
}

/** One line of the answers file: what came back, as it came, so that it can be read again. */
export interface Kept {
  key: string;
  /** The row it was for. For people who open the file; the key is what counts. */
  model: string;
  /** The company's reply, word for word, with the key hidden. */
  got?: string;
  /** What a plain function returned. */
  reply?: Reply;
  /** The company said that the model's answer was no good and gave no reply. */
  badAnswer?: string;
  ms: number;
}

/** Where answers are kept between runs. */
export interface Store {
  get(key: string): Kept | undefined;
  put(kept: Kept): void;
}

/** Why there is nothing to grade. */
export type NoAnswer = 'cutOff' | 'refused' | 'notJson' | 'failed';

/** A kept answer, read and ready to grade. */
export interface Answer {
  call: Call;
  /** Missing only when the company gave no reply. */
  reply?: Reply;
  /** Missing when there is nothing to grade; `none` then says why. */
  json?: Json;
  none?: NoAnswer;
  /** Missing when tokens or price are unknown. */
  dollars?: number;
  ms: number;
}

// ---------- results ----------

export interface Tally {
  right: number;
  of: number;
}

/** pass clearly; pass, but it could be luck; don't pass; some answers are missing. */
export type Verdict = 'clear' | 'maybe luck' | 'no' | 'not finished';

export interface Row {
  model: string;
  /** Different cases with every round answered, however often each was asked. */
  cases: number;
  /** Cases that were right in every round. */
  right: number;
  /** Cases that were right in some rounds and wrong in others. */
  unsteady: number;
  /** Where the true share probably lies (95%). */
  range: [low: number, high: number];
  /** The cases marked unseen, when there are any. They are part of `cases` too. */
  unseen?: Tally;
  /** Answers with nothing to grade, by reason. */
  noAnswer: Record<NoAnswer, number>;
  /** The `must` fields it got wrong at least once, unseen cases left out. */
  mustMissed: string[];
  /** It got a `must` field wrong in an unseen case. */
  unseenMust?: true;
  /** Dollars for 1,000 questions. Missing means unknown, and unknown never wins. */
  dollarsPer1000?: number;
  /** The middle time for one answer. */
  ms: number;
  verdict: Verdict;
}

/** One answer, graded. */
export interface Result {
  answer: Answer;
  checks: Check[];
  ok: boolean;
}

/** A row with what is behind it. */
export interface Scored extends Row {
  /** By field. Answers with nothing to grade are left out, and so are unseen cases. */
  fields: Map<string, Tally>;
  results: Result[];
}

export interface FixReport {
  name: string;
  /** Answers it made right, and ones it made wrong. Unseen cases are not looked at. */
  helped: Result[];
  broke: Result[];
  /** Also when it only corrects a part of some answers, and breaks none. */
  kept: boolean;
  /** What it threw. It is left out then. */
  error?: string;
}

/** A question or a whole model that could not be asked, in words for a person. */
export interface Trouble {
  model: string;
  /** Missing when the whole model was left. */
  caseId?: string;
  message: string;
}

export interface RunResult {
  /** With the fixes that were kept, in the job's order. */
  rows: Scored[];
  /** The rows without fixes. The same as `rows` when none was kept. */
  before: Scored[];
  /** The cheapest that passes, among those with a known cost. */
  cheapest?: Scored;
  /**
   * Cheaper models that would pass with fixes that were left out because they break answers of another
   * model. Take the other model out of the job to use one.
   */
  onItsOwn?: { model: string; dollarsPer1000: number; fixes: string[] }[];
  fixes: FixReport[];
  /** Set when there are under 20 different cases: too few to choose a model by. */
  tooFew?: true;
  /** Dollars this run cost, at most. 0 when nothing was asked. */
  spent: number;
  /** Calls that may have cost something nobody knows. They are not in `spent`. */
  uncounted?: number;
  /** Whether the money limit ended it. */
  stopped: boolean;
  trouble: Trouble[];
}
