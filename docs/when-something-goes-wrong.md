# When something goes wrong

Look for the words you see on the screen. Names in them, such as the company, will differ. The words between brackets at the
end of a message are the company's own.

- [Before anything is sent](#before-anything-is-sent): nothing was asked, and nothing was paid.
- [While it asks](#while-it-asks): answers that came are kept. Run the same command again, and only the rest is asked.
- [In the report](#in-the-report): the run worked, and the report warns you.

Most messages about a job name the setting and say what to write. Only those that need more words are here.

## Before anything is sent

### There is no file job.json

Go to the folder of your job first, or write the whole path. To make a new job: `npx cheapest-that-passes init`.

### job.json can't be read

The file is not proper JSON. The message says where. Often a comma is missing between two parts, or there is one too many
after the last. Text needs `"` around it, and a `"` inside text is written `\"`. JSON has no comments.

### job.ts can't be loaded

There is a mistake in your code, or it imports something that isn't there. The rest of the message says what.

### job.ts is read as an old kind of JavaScript

Run `npm pkg set type=module` in the folder of your job. It changes `"type"` in `package.json`. If other files there need the
old kind, name your job `job.mts` instead.

### "models" should list at least one model

The list is empty, because `init` found no key. Put a key in `.env` and run `init` again, or write a model yourself.

### "gpt-6-luna" should be company:model

Write the company in front, as in `"openai:gpt-6-luna"`. For a company that is not built in, see
[Add a model](add-a-model.md).

### "temperature" is not a setting of the model openai:gpt-6-luna

A company's own words go inside `settings`: `{ "model": "openai:gpt-6-luna", "settings": { "temperature": 0 } }`.

### "sumary" under "grade" is in no case's "expect"

The name is misspelt, or no case mentions this field. For a field in a list, write `items[].title`.

### Nothing in case "1" is graded

All that this case expects is ignored under `grade`, so any answer would pass. Add a field that counts.

### Case "1": this answer should be wrong, but it passes

An answer you listed under `wrong` is right by your own rules. Good that you found it now. The message says which rule to make
stricter.

### Case "2" is marked unseen, but it has the same input as "1"

An unseen case has to be new to you and to your fixes. Give it another input.

### "key" should be the name of an environment variable

If you wrote the key itself in the job, take it out, and write a name such as `ACME_API_KEY`. The key goes in `.env`. If you
shared the file, make a new key and delete the old one.

If you wrote a name, it has to end in `_API_KEY`. Put the key in `.env` under such a name.

### gives another request each time

Your class puts the time or a random value in its request. Every run would then pay for all questions again. Take it out.

### is asked without an answer limit

Your class doesn't send `maxTokens`, or not under a name the service uses. One answer could then cost any amount. See
[What request gets](add-a-model.md#what-request-gets).

### A provider's url should start with https://

A key sent over `http://` can be read on the way. Only a program on your own computer may use it.

### OPENAI_API_KEY is only sent to OpenAI

A job sends the key of a built-in company to another address. That is stopped, because a job from a stranger could steal your
key this way. If the address is yours, give its key a name of its own.

### OPENAI_API_KEY is not set

Put `OPENAI_API_KEY=your-key` in a file called `.env`, in the same folder as the job. In your own code, `ask` and `run` don't
read that file: start with `node --env-file=.env`.

### --yes doesn't cover that

The job sends a key from your environment to an address that isn't built in. A job from someone else could steal your key that
way. If you know the address, add `--trust https://api.acme.example`, or put the key in the `.env` beside the job. Without
`--yes` you are asked.

### should name a file inside the folder of the job

What is in the cases is sent to companies, so a job can't name just any file on your computer. Put the cases beside the job.

### No price is known for openai:brand-new

The model is newer than the price list, its name is misspelt, or one of its `settings` changes the price. Find the name with
`npx cheapest-that-passes models`, or add a `price`. See [Add a model](add-a-model.md#built-in).

A program on your own computer needs a price too, because it may pass the question on to a company that charges. If the model
runs on your computer, the price is 0.

### One of your keys is written in the question or the settings

A key stands in your instructions, a case or `settings`. Take it out. It would have been sent as text.

### which is not installed here

A `job.ts` needs the package in its folder: `npm install --save-dev ../cheapest-that-passes`. A `job.json` doesn't.

### --yes needs a limit too

With `--yes` nobody is asked, so say how much it may cost: `--yes --max-dollars 1`.

### "thinking" isn't known for this provider

Services that copy OpenAI's format each have their own words for it. Use `settings`, often
`{ "reasoning_effort": "low" }`.

## While it asks

### OpenAI refused the key in OPENAI_API_KEY

The key is wrong, old, or may not use this model. Copy it again, all of it. If that doesn't help, make a new one on the page in
the message.

### OpenAI says there is no credit left

Your account there has no money, or has reached its own limit. Add credit on the company's page. A paid chat subscription is
often a separate thing and doesn't count.

### OpenAI doesn't know a model called "gpt-7"

Check the name with `npx cheapest-that-passes models`. If it is right, your account may not have this model yet.

### Ollama on your own computer has no model called "llama3.2"

Get it first: `ollama pull llama3.2`.

### This question is too long for gpt-6-luna

Shorten the input or the instructions. A lower `maxTokens` can also help, because some models count the answer in the same
space.

### OpenAI can't use this schema

Companies differ in what they take. Start from
[a schema that most companies take](companies.md#a-schema-that-most-companies-take), or leave `schema` out and describe the
answer in the instructions.

### gpt-6-luna can't do "thinking": "high"

This model doesn't have that level, or doesn't think at all. Try another level, or leave `thinking` out.

### OpenAI is too busy, or you are asking too fast

The tool has waited and tried four times. New accounts may often ask only a few questions a minute. Wait a minute and run it
again.

### OpenAI has a problem on its side

Not your fault. The tool has tried four times. Run it again later. The tries may have been charged, so their money stays set
aside.

### OpenAI gave no answer in 120 seconds

The model is slow, or thinks for a long time. Allow more time with `--timeout 300`, or set `thinking` lower. The question may
have been charged, so its money stays set aside.

### OpenAI took too long to answer

The company itself gave up waiting. Run it again. If it goes on, use a lower `thinking` or shorter cases.

### Could not reach OpenAI

You have no connection, or a company network blocks the address. For a service of your own, check its `url`.

### Nothing answers on this computer

The program with the model isn't running. Start it. For Ollama, open the app or run `ollama serve`.

### The connection to OpenAI was lost

It broke while the answer was on its way. Run it again. The question may have been charged.

### OpenAI sent the question on to another address

The `url` is old or not complete. The new address was not followed, so that your key goes nowhere else. Look up the right one.

### OpenAI refused this question

The company's own words are at the end of the message. If they name one of your `settings`, correct it or take it out. If they
name the text, the company doesn't allow it.

### gpt-6-luna didn't answer with proper JSON

The company saw that the model's JSON was broken and sent no answer. The case counts as wrong. If it happens often, use another
model, or leave `schema` out.

### The reply could not be read

Your own class threw an error in `read`. Correct it and run again: the replies are kept, so this is free. See
[Test your class](add-a-model.md#test-your-class).

### Your function failed

The function you gave as a provider threw an error. Its words follow.

### Not asked further: its first 3 questions all failed

The tool gives up on a model that never answered, so that you don't wait or pay for nothing. Fix what the rest of the message
says, and run again.

### Stopped before the $1 limit

The next question could have passed your limit. The answers so far are kept. Run again to go on: each run starts to count
from zero. Or allow more with `--max-dollars 3`. Before each question the tool sets aside the most it can cost, which is much more than it usually costs. So
a lower `maxTokens` also helps.

### can cost up to about

One question alone could pass your limit, so running again wouldn't help, and this model isn't asked. Allow more with
`--max-dollars`, or lower `maxTokens` in the job. Leave room for thinking, which counts too.

### more than the most it should

An answer cost more than its longest length allows. The company or the program doesn't keep to `maxTokens`, or your `price` is
wrong. The money limit can't hold for such a model, so it isn't asked further. The answer is kept.

### Nobody knows what 1 call cost

A model has no price, or the service didn't say how long the answer was. This money is not in the total. Look at the company's
page. A model with an unknown cost can't be named the cheapest.

### is not a kept answer

The file with kept answers was changed, or it is another file. Delete the line the message names, or keep the answers elsewhere
with `--answers other.jsonl`.

## In the report

### (tie)

These models pass at the same cost. The one with more right answers is named as the cheapest.

### which was left out because it breaks right answers of another model

A fix has to be good for every model in the job. This one makes a cheaper model pass, but spoils another. If you want the cheap
one, take the others out of the job. The answers are kept, so running again is free.

### 1 answer was cut off

The answer reached `maxTokens` before its end. Thinking counts too. Raise `maxTokens`, or set `thinking` lower. Don't judge the
model before that.

### 1 answer was refused

The model didn't want to answer. Look at the case. Another model may answer it.

### 1 answer was not JSON

`--misses` shows what it said. Say "Answer with JSON" in the instructions and show the form. A `schema` helps too.

### 1 case was right only some of the time

You asked each case more than once, and the model wasn't steady. The case counts as wrong.

### it could be luck

The model got enough cases right, but there are too few to be sure. Add more cases. With under 20, don't choose by the result.

### A rule of your own stopped with an error

The function you wrote under `grade` threw an error on an answer, often because something it looks for wasn't there. That
counts as wrong. `--misses` shows the error. Make the rule return text for such an answer.

### These pass, but their cost is unknown

Add a `price` to the model. The answers are kept, so running again is free.

### No model passes

Look at what they got wrong, with `--misses`. In this order: make the instructions clearer, check that your expected answers are
fair, use a rule such as `loose` where only the writing differs, write a fix, or try a stronger model.

### No model has answered every case yet

Something stopped the run. The messages above the table say what. Run it again when that is solved.

### no: it breaks some

This fix corrected some answers and made right ones wrong, so it was left out. Make it apply to fewer inputs.

### yes: it corrects a part

This fix made something right, but no whole answer yet. Another fix may correct the rest.

## Something else

A message with lines that start with `at` is a fault in the tool, or in your own `job.ts`. If your file is not named in those
lines, please report it. Leave out your key and your cases.
