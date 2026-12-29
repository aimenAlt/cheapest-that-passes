/** Support emails to tickets. `npm run demo` runs it on two made-up models, without a key. */
import { defineJob } from '../../src/index.ts';
import { pretend } from '../pretend.ts';

export default defineJob({
  cases: './cases.json',

  // Made up, so the example needs no key. Yours are "openai:…", "anthropic:…" and so on.
  providers: { pretend: pretend(import.meta.url) },
  models: [
    { model: 'pretend:large', price: { input: 3, output: 15 } },
    { model: 'pretend:small', price: { input: 0.1, output: 0.4 } },
  ],

  // A model passes with 9 of 10 cases fully right.
  pass: 0.9,

  grade: {
    'tickets[].title': 'ignore', // Any wording will do.
    'tickets[].new_topic': 'filled', // There has to be one, whatever it is called.
  },

  instructions: `Turn the email into support tickets, one for each separate request.
type: bug, billing, question or feature.
urgent: true only when the email says that something is stopping them now.
topic: login, payments, exports or mobile app, or null when none fits.
new_topic: a short name for a new topic when none fits, else null.`,

  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['tickets'],
    properties: {
      tickets: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['type', 'urgent', 'topic', 'new_topic', 'title'],
          properties: {
            type: { type: 'string', enum: ['bug', 'billing', 'question', 'feature'] },
            urgent: { type: 'boolean' },
            topic: { type: ['string', 'null'] },
            new_topic: { type: ['string', 'null'] },
            title: { type: 'string' },
          },
        },
      },
    },
  },

  fixes: [
    {
      name: 'Shouting is not urgent by itself',
      apply(answer, input) {
        const stopped = /can't|cannot|nobody can|failing|stuck|is down/i.test(input);
        if (!stopped) for (const t of answer.tickets) t.urgent = false;
        return answer;
      },
    },
    {
      name: 'An email that says sorry is a question',
      apply(answer, input) {
        if (/sorry/i.test(input)) for (const t of answer.tickets) t.type = 'question';
        return answer;
      },
    },
  ],
});
