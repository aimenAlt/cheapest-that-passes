/** Product reviews to points, with subjects that exist and new ones. The answers are made up. */
import { defineJob } from '../../src/index.ts';
import { pretend } from '../pretend.ts';

const nullable = { type: ['string', 'null'] };

export default defineJob({
  cases: './cases.json',

  // Made up, so the example needs no key. Yours are "openai:…", "anthropic:…" and so on.
  providers: { pretend: pretend(import.meta.url) },
  models: [
    { model: 'pretend:large', price: { input: 3, output: 15 } },
    { model: 'pretend:small', price: { input: 0.1, output: 0.4 } },
  ],

  // The summaries are free, so the cases don't mention them. For a new subject the cases say
  // { "$new": [the subjects there are] }: any name will do, but not one that exists already.
  instructions: `Read the product review and list its points, one for each thing the person talks about.

about: Delivery, Quality, Size, Price or Support, or null when none of them fits.
new_subject: a short name for a new subject when none fits, or null.
feeling: "good", "bad" or "neutral".
summary: a few words.
needs_reply: true when the person asks something or wants something done.`,

  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['needs_reply', 'points'],
    properties: {
      needs_reply: { type: 'boolean' },
      points: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['about', 'new_subject', 'feeling', 'summary'],
          properties: {
            about: nullable,
            new_subject: nullable,
            feeling: { type: 'string', enum: ['good', 'bad', 'neutral'] },
            summary: { type: 'string' },
          },
        },
      },
    },
  },

  fixes: [
    {
      name: 'A question or a wish needs a reply',
      apply: (answer, input) => ({
        ...answer,
        needs_reply: answer.needs_reply || /\?|\bplease\b|\bi want\b/i.test(input),
      }),
    },
  ],
});
