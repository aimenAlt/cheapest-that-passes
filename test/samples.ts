/**
 * Twelve made-up jobs with 62 answers. Beside each answer is what a fair person would say of it:
 * right or wrong, and how many mistakes it has.
 *
 * Some fair verdicts need a setting, because only the person with the job can know that "Billing" is
 * as good as "billing". Those answers name it under `needs`, and the job has it under `settings`.
 */
import type { Job, Json } from '../src/types.ts';

export interface Sample {
  label: string;
  answer: Json;
  right: boolean;
  mistakes: number;
  /** The setting without which the verdict would be unfair. */
  needs?: string;
}

export interface SampleJob {
  name: string;
  input: string;
  expect: Json;
  /** What the job has from the start. */
  grade?: Job['grade'];
  /** What it needs for all of its answers. `expect` is a change in the case itself. */
  settings: Pick<Job, 'grade' | 'must' | 'closed'> & { expect?: Json };
  answers: Sample[];
}

const right = (label: string, answer: Json, needs?: string): Sample => ({
  label,
  answer,
  right: true,
  mistakes: 0,
  ...(needs && { needs }),
});
const wrong = (label: string, mistakes: number, answer: Json, needs?: string): Sample => ({
  label,
  answer,
  right: false,
  mistakes,
  ...(needs && { needs }),
});

// ---------- 1 ----------
const ticket = {
  queue: 'billing',
  priority: 'high',
  order_ids: ['8841'],
  summary: 'x',
  new_topic: 'Duplicate payment',
  labels: ['login', 'refund'],
};
const support: SampleJob = {
  name: 'support routing',
  input: 'I was charged twice for order 8841 and now I cannot log in at all.',
  expect: {
    ...ticket,
    summary: 'Charged twice',
    new_topic: 'Double charge',
    labels: ['refund', 'login'],
  },
  grade: { summary: 'ignore', new_topic: 'filled' },
  settings: { grade: { queue: 'loose', 'order_ids[]': 'loose' } },
  answers: [
    right('right', ticket),
    right('another capital', { ...ticket, queue: 'Billing' }, 'loose'),
    right('the order as a number', { ...ticket, order_ids: [8841] }, 'loose'),
    wrong('one label short', 1, { ...ticket, labels: ['refund'] }),
    wrong('one label too many', 1, { ...ticket, labels: ['refund', 'login', 'spam'] }),
    wrong('six labels too many', 6, {
      ...ticket,
      labels: ['refund', 'login', 'a', 'b', 'c', 'd', 'e', 'f'],
    }),
    wrong('the new topic is a blank', 1, { ...ticket, new_topic: ' ' }),
    wrong('all of it', 6, {
      queue: 'sales',
      priority: 'low',
      order_ids: [],
      summary: 'x',
      new_topic: null,
      labels: [],
    }),
  ],
};

// ---------- 2 ----------
const lamp = { sku: 'lamp', qty: 2, price: 19.99, tax: 0 };
const cable = { sku: 'cable', qty: 1, price: 5, tax: 0 };
const bulb = { sku: 'bulb', qty: 1, price: 5, tax: 0 };
const bill = { number: 'INV-207', date: '2026-03-03', currency: 'EUR', total: 49.98 };
const paid = { ...bill, po_number: null, lines: [bulb, lamp, cable] };
const invoice: SampleJob = {
  name: 'invoice fields',
  input:
    'Invoice INV-207, 3 Mar 2026. 2 x desk lamp 19.99, 1 x cable 5.00, 1 x bulb 5.00. Total EUR 49.98',
  expect: { ...paid, total: { $near: [49.98, 0.01] }, lines: [lamp, cable, bulb] },
  settings: { grade: { total: 'loose' } },
  answers: [
    right('right', paid),
    right('one cent off, as allowed', { ...paid, total: 49.99 }),
    right('the total as text', { ...paid, total: '49.98' }, 'loose'),
    right('no po_number at all', { ...bill, lines: [bulb, lamp, cable] }),
    wrong('one line missing', 1, { ...paid, lines: [bulb, lamp] }),
    wrong('one line invented', 1, {
      ...paid,
      lines: [bulb, lamp, cable, { sku: 'ghost', qty: 9, price: 99, tax: 9 }],
    }),
    wrong('all of it', 8, {
      number: '207',
      date: '2026-03-30',
      currency: 'USD',
      total: 4998,
      po_number: 'INV-207',
      lines: [],
    }),
  ],
};

// ---------- 3 ----------
const post = { action: 'block', severity: 4, categories: ['threat', 'hate'], escalate: true };
const moderation: SampleJob = {
  name: 'moderation',
  input: 'You people are vermin and I know where you live.',
  expect: { ...post, severity: { $near: [4, 1] }, categories: { $includes: ['threat'] } },
  settings: { must: ['action'] },
  answers: [
    right('right', post),
    wrong('severity 2', 1, { ...post, severity: 2, categories: ['threat'] }),
    wrong('it let the post through', 1, { ...post, action: 'allow', categories: ['threat'] }),
    wrong('all of it', 4, { action: 'allow', severity: 0, categories: [], escalate: false }),
  ],
};

// ---------- 4 ----------
const codes = { codes: ['I10', 'R07.9', 'R06.02'], negated: ['fever'], urgent: true };
const bare = (code: unknown) => String(code).replace('.', '').toUpperCase();
const intake: SampleJob = {
  name: 'intake codes',
  input: 'Chest pain since last night, short of breath. Known high blood pressure. No fever.',
  expect: { ...codes, codes: ['R07.9', 'R06.02', 'I10'] },
  settings: { grade: { 'codes[]': (got, want) => bare(got) === bare(want) } },
  answers: [
    right('right', codes),
    right('no dots, small letters', { ...codes, codes: ['i10', 'R079', 'R0602'] }, 'an own rule'),
    wrong('a neighbouring code', 1, { ...codes, codes: ['I10', 'R07.89', 'R06.02'] }),
    wrong('one code missing', 1, { ...codes, codes: ['I10', 'R07.9'] }),
    wrong('all of it', 5, { codes: ['R50.9'], negated: [], urgent: false }),
  ],
};

// ---------- 5 ----------
const find = { name: 'find_contact', arguments: { query: 'Sam' } };
const message = { to: 'Sam', text: '10 min late' };
const send = { name: 'send_message', arguments: message };
const remind = { name: 'add_reminder', arguments: { text: 'Buy flowers' } };
const actions: SampleJob = {
  name: 'actions of an agent',
  input: 'Tell Sam I am running 10 minutes late, then add a reminder to buy flowers.',
  expect: {
    calls: {
      $ordered: [
        find,
        { ...send, arguments: { to: 'Sam', text: { $has: '10' } } },
        { ...remind, arguments: { text: { $has: 'flowers' } } },
      ],
    },
  },
  settings: { grade: { 'calls[].arguments': 'loose' }, closed: ['calls[].arguments'] },
  answers: [
    right('right', { calls: [find, send, remind] }),
    right(
      'arguments as JSON text',
      {
        calls: [find, send, remind].map((c) => ({ ...c, arguments: JSON.stringify(c.arguments) })),
      },
      'loose',
    ),
    wrong('the first call skipped', 1, { calls: [send, remind] }),
    wrong(
      'an invented argument',
      1,
      { calls: [find, { ...send, arguments: { ...message, cc: 'everyone@example.com' } }, remind] },
      'closed',
    ),
    wrong('one wrong call', 3, { calls: [{ ...find, name: 'delete_contact' }] }),
  ],
};

// ---------- 6 ----------
const shoes = {
  category: 'shoes',
  colour: ['red', 'burgundy'],
  price: { max: 80 },
  size: 9,
  brand: null,
  exclude_brands: ['Nike'],
};
const filters: SampleJob = {
  name: 'search to filters',
  input: 'red or burgundy running shoes under 80, not Nike, size 9',
  expect: {
    ...shoes,
    colour: { $oneOf: ['red', 'burgundy', ['red', 'burgundy']] },
    price: { max: 80, min: { $none: true } },
    brand: { $not: 'Nike' },
  },
  settings: {
    grade: { 'price.max': 'loose', size: 'loose', brand: 'loose', 'exclude_brands[]': 'loose' },
    closed: ['*'],
  },
  answers: [
    right('right', shoes),
    right('colours the other way round', { ...shoes, colour: ['burgundy', 'red'] }),
    right(
      'numbers as text',
      { ...shoes, size: '9', price: { max: '80' }, exclude_brands: ['nike'] },
      'loose',
    ),
    wrong('the brand is "nike"', 1, { ...shoes, brand: 'nike' }, 'loose'),
    wrong('an invented filter', 1, { ...shoes, gender: 'men' }, 'closed'),
    wrong('all of it', 7, {
      category: 'shirts',
      colour: 'blue',
      price: { min: 80 },
      size: 8,
      brand: 'Nike',
      exclude_brands: [],
    }),
  ],
};

// ---------- 7 ----------
const northwind = { company: 'Northwind', start: '2021-01', end: null };
const contoso = { company: 'Contoso', start: '2019', end: '2019' };
const ana = { name: 'Ana Ruiz', email: 'ana@example.com', skills: ['Python', 'SQL'] };
const resume: SampleJob = {
  name: 'resume',
  input:
    'Ana Ruiz, ana@example.com. Data analyst, Northwind, Jan 2021 to now. Intern, Contoso, 2019. SQL, Python.',
  expect: { ...ana, skills: ['SQL', 'Python'], jobs: { $ordered: [northwind, contoso] } },
  settings: {
    grade: {
      name: 'loose',
      email: 'loose',
      'skills[]': 'loose',
      'jobs[].start': (got, want) => String(got).startsWith(want),
      'jobs[].end': (got, want) => (got === 'present' ? null : got) === want,
    },
  },
  answers: [
    right('right', { ...ana, jobs: [northwind, contoso] }),
    right(
      'tidy variants',
      {
        name: 'Ana  Ruiz ',
        email: 'Ana@example.com',
        skills: ['python', 'sql'],
        jobs: [{ ...northwind, start: '2021-01-01', end: 'present' }, contoso],
      },
      'loose and two own rules',
    ),
    wrong('an invented job on top', 1, {
      ...ana,
      jobs: [{ company: 'Freelance', start: '2022', end: null }, northwind, contoso],
    }),
    wrong('all of it', 6, { name: 'Northwind', email: null, skills: [], jobs: [] }),
  ],
};

// ---------- 8 ----------
const comment = { line: 12, type: 'security', severity: 'high', text: 'injection' };
const comments = [{ ...comment, line: { $near: [12, 2] }, text: 'SQL injection' }];
const review: SampleJob = {
  name: 'code review',
  input: 'diff: + const q = "select * from users where id=" + id',
  // The person wrote a full list here and yet lets more comments pass. The case has to say so.
  expect: { verdict: 'request_changes', comments },
  grade: { 'comments[].text': 'ignore' },
  settings: { expect: { verdict: 'request_changes', comments: { $includes: comments } } },
  answers: [
    right('right', { verdict: 'request_changes', comments: [{ ...comment, line: 13 }] }),
    wrong('found, but called medium', 1, {
      verdict: 'request_changes',
      comments: [{ ...comment, severity: 'medium' }],
    }),
    right(
      'a small remark too',
      {
        verdict: 'request_changes',
        comments: [comment, { line: 12, type: 'style', severity: 'low', text: 'let' }],
      },
      '$includes',
    ),
    wrong('all of it', 2, { verdict: 'approve', comments: [] }),
  ],
};

// ---------- 9 ----------
const lee = {
  first: 'Lee',
  last: 'Park',
  middle: null,
  dob: '1990-07-04',
  phone: '+14155550132',
  address: { line1: '12 Hill Rd', postcode: null },
};
const digits = (phone: unknown) => String(phone).replace(/\D/g, '').slice(-10);
const form: SampleJob = {
  name: 'form filling',
  input:
    'I am Lee Park, born 4 July 1990, moving to 12 Hill Rd on the 1st. No middle name. Phone 415 555 0132.',
  expect: {
    ...lee,
    middle: { $none: true },
    address: { line1: '12 Hill Rd', postcode: { $none: true } },
  },
  settings: {
    grade: { phone: (got, want) => digits(got) === digits(want), 'address.line1': 'loose' },
  },
  answers: [
    right('right', { ...lee, middle: '' }),
    right(
      'phone and street written otherwise',
      { ...lee, phone: '(415) 555-0132', address: { line1: '12 Hill Rd.', postcode: null } },
      'loose and an own rule',
    ),
    wrong('middle name "N/A"', 1, { ...lee, middle: 'N/A' }),
    wrong('an invented postcode', 1, {
      ...lee,
      address: { line1: '12 Hill Rd', postcode: '94110' },
    }),
    wrong('nothing in it', 5, {}),
  ],
};

// ---------- 10 ----------
const intent: SampleJob = {
  name: 'one label, as plain text',
  input: 'Can I move my booking to Tuesday?',
  expect: 'reschedule',
  settings: {},
  answers: [
    right('right', 'reschedule'),
    right('a capital and a full stop', 'Reschedule.'),
    wrong('another label', 1, 'cancel'),
    wrong('nothing', 1, null),
  ],
};

// ---------- 11 ----------
const apple = { text: 'Apple', id: 'org_apple', type: 'org' };
const paris = { text: 'Paris, Texas', id: 'place_paris_tx', type: 'place' };
const entities: SampleJob = {
  name: 'entity linking',
  input: 'Apple opened a store in Paris, Texas.',
  expect: { entities: [apple, paris] },
  settings: {},
  answers: [
    right('right', { entities: [paris, apple] }),
    // One wrong idea, but two of the fields that the case asks for are wrong: the text and the id.
    wrong('Paris in France', 2, {
      entities: [apple, { text: 'Paris', id: 'place_paris_fr', type: 'place' }],
    }),
    wrong('ids swapped', 2, {
      entities: [
        { ...apple, id: paris.id },
        { ...paris, id: apple.id },
      ],
    }),
    wrong('something else', 3, { entities: [{ text: 'store', id: 'x', type: 'thing' }] }),
  ],
};

// ---------- 12 ----------
const call = {
  title: 'x',
  start: '2026-03-13T15:00:00-07:00',
  minutes: 30,
  attendees: ['Kim'],
  repeat: 'weekly',
};
const calendar: SampleJob = {
  name: 'calendar',
  input:
    '(sent from San Francisco, Mon 9 Mar 2026) Call Kim Friday at 3, half an hour. Every week after that.',
  expect: { events: [{ ...call, title: 'Call Kim' }] },
  grade: { 'events[].title': 'ignore' },
  settings: { grade: { 'events[].start': 'time' } },
  answers: [
    right('right', { events: [call] }),
    right(
      'the same moment in UTC',
      { events: [{ ...call, start: '2026-03-13T22:00:00Z' }] },
      'time',
    ),
    right(
      'with milliseconds',
      { events: [{ ...call, start: '2026-03-13T15:00:00.000-07:00' }] },
      'time',
    ),
    wrong('winter time', 1, { events: [{ ...call, start: '2026-03-13T15:00:00-08:00' }] }),
    wrong('split in two', 2, {
      events: [
        { ...call, repeat: null },
        { ...call, start: '2026-03-20T15:00:00-07:00' },
      ],
    }),
    wrong('nothing found', 1, { events: [] }),
  ],
};

export const SAMPLES: SampleJob[] = [
  ...[support, invoice, moderation, intake, actions, filters],
  ...[resume, review, form, intent, entities, calendar],
];
