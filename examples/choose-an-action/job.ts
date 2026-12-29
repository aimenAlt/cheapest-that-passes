/** A shop's assistant chooses what to do with a message, and with which details. */
import { defineJob } from '../../src/index.ts';
import { pretend } from '../pretend.ts';

export default defineJob({
  cases: './cases.json',

  // Made up, so the example needs no key. Yours are "openai:…", "anthropic:…" and so on.
  providers: { pretend: pretend(import.meta.url) },
  models: [
    { model: 'pretend:large', price: { input: 3, output: 15 } },
    { model: 'pretend:medium', price: { input: 0.5, output: 2 } },
    { model: 'pretend:small', price: { input: 0.1, output: 0.4 } },
  ],

  must: ['action'], // One wrong action, such as a refund nobody should get, and the model fails.
  closed: ['arguments'], // An argument that you didn't write is a mistake.
  grade: {
    'arguments.reason': 'filled', // There has to be one, in any words.
    'arguments.order': 'loose', // "a-1009" is fine for "A-1009".
    'arguments.amount': 'loose', // "19.99" is fine for 19.99.
    'arguments.address': 'loose',
  },

  instructions: `You answer messages sent to a small web shop. Choose one action for the message.

track_order { order }: the customer wants to know where an order is.
refund { order, amount }: the customer wants the money back, and it was delivered 30 days ago or less.
change_address { order, address }: only while the order is still being packed.
hand_over { reason }: everything else, anything dangerous, and whenever the customer asks for a person.

Answer with { "action": …, "arguments": { … } }. Give the arguments listed for that action, and no others.`,
});
