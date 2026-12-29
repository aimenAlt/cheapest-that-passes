# Rules

How you say what counts.

- Only what you write in `expect` is checked. Other fields in the answer are let through.
- What you write must be there exactly, unless you say otherwise.
- A case is right when every check in it is right.
- An answer is an object, or one single value such as a label. Put a list in an object: `{ "items": [ … ] }`.

There are two ways to say otherwise. **`grade`** is for a field in every case. **A `$` rule** is for one place in one case.

Each example below is a part of a `job.json`. The table under it shows which answers are right. Everything here is free to
try: before a run asks you to go, it shows in plain words what will be checked.

## For a field in every case

Write these under `grade`, with the name of the field.

### exact

The same value. You don't have to write it, because it is what happens by itself.

```json part
{ "cases": [{ "input": "I was charged twice", "expect": { "team": "billing", "count": 2 } }] }
```

| Answer                                               | Right?                     |
| ---------------------------------------------------- | -------------------------- |
| `{ "team": "billing", "count": 2 }`                  | yes                        |
| `{ "count": 2, "team": "billing", "mood": "angry" }` | yes, extra fields are fine |
| `{ "team": "Billing", "count": 2 }`                  | no, a capital              |
| `{ "team": "billing", "count": "2" }`                | no, text and not a number  |

### loose

The same, but the writing may differ. These don't matter: capitals, extra spaces, quotes or `**` around it, punctuation at the
end, straight or curly quotes, the kind of dash, and `"5"` for 5.

```json part
{
  "cases": [{ "input": "Ana López ordered 5", "expect": { "name": "Ana López", "count": 5 } }],
  "grade": { "name": "loose", "count": "loose" }
}
```

| Answer                                    | Right?                |
| ----------------------------------------- | --------------------- |
| `{ "name": "ana  lópez.", "count": "5" }` | yes                   |
| `{ "name": "Ana Lopez", "count": 5 }`     | no, another letter    |
| `{ "name": "Ana", "count": 5 }`           | no, a part is missing |

Still wrong are a comma inside a number (`"1,250"` for 1250), a letter without its accent, and the number 1.1 where you
wrote the text `"1.10"`, which may be a version.

### filled

Something has to be there, whatever it says. Where you expect `null`, nothing may be there.

```json part
{
  "cases": [{ "input": "The app is down", "expect": { "title": "App is down", "due": null } }],
  "grade": { "title": "filled", "due": "filled" }
}
```

| Answer                                        | Right?                      |
| --------------------------------------------- | --------------------------- |
| `{ "title": "Outage reported", "due": null }` | yes                         |
| `{ "title": "Outage reported" }`              | yes, missing is nothing too |
| `{ "title": " ", "due": null }`               | no, a space is nothing      |
| `{ "title": "Outage", "due": "2026-03-13" }`  | no, a date nobody mentioned |

### time

The same moment, in any time zone. Write a day as `2026-03-13` and a time as `2026-03-13T15:00:00Z`.

```json part
{
  "cases": [
    { "input": "Call at 3 pm London time on 13 March", "expect": { "at": "2026-03-13T15:00:00Z" } }
  ],
  "grade": { "at": "time" }
}
```

| Answer                                  | Right?                       |
| --------------------------------------- | ---------------------------- |
| `{ "at": "2026-03-13T15:00:00Z" }`      | yes                          |
| `{ "at": "2026-03-13T16:00:00+01:00" }` | yes, the same moment         |
| `{ "at": "2026-03-13T15:00:00" }`       | no, the time zone is missing |
| `{ "at": "2026-03-13" }`                | no, only the day             |

### ignore

Not checked. Useful when your cases hold whole answers from an older system.

```json part
{
  "cases": [{ "input": "The page stays white", "expect": { "kind": "bug", "id": 17 } }],
  "grade": { "id": "ignore" }
}
```

| Answer                             | Right?         |
| ---------------------------------- | -------------- |
| `{ "kind": "bug", "id": 99 }`      | yes            |
| `{ "kind": "question", "id": 17 }` | no, wrong kind |

### Your own rule

In a `job.ts`, a rule can be a function. Return `true` when it is right. Otherwise return `false`, or text that says why.
It gets the answer's value, the value you expect, and `{ input, answer }`.

```ts job.ts
import { defineJob } from 'cheapest-that-passes';

export default defineJob({
  instructions:
    'Read the receipt. Answer with JSON: {"total": a number, "words": a short summary}.',
  models: ['openai:gpt-6-luna'],
  cases: [{ input: 'Coffee 3.50, cake 4.00', expect: { total: 7.5, words: 'Coffee and cake' } }],
  grade: {
    total: (actual, expected) =>
      Math.abs(actual - expected) < 0.01 || `off by ${actual - expected}`,
    words: (actual) => (typeof actual === 'string' && actual.length <= 40) || 'too long',
  },
});
```

| Answer                                             | Right?               |
| -------------------------------------------------- | -------------------- |
| `{ "total": 7.5, "words": "A coffee and a cake" }` | yes                  |
| `{ "total": 8, "words": "Coffee and cake" }`       | no, the total is off |

A `job.ts` needs the package: `npm install --save-dev ../cheapest-that-passes`, and then once `npm pkg set type=module`.

A rule that stops with an error counts as wrong. If it stops on the answer you expect, the job is not run.

### Names of fields

| Write           | Means                          |
| --------------- | ------------------------------ |
| `title`         | The field `title`              |
| `address.city`  | `city` inside `address`        |
| `items[]`       | Every item of the list `items` |
| `items[].title` | `title` in every item          |
| `*`             | Every field                    |

The closest name wins. A rule for an object or a list also counts for what is inside it. Here all is loose, but the code is
exact:

```json part
{
  "cases": [
    { "input": "Oslo, code aB1", "expect": { "address": { "city": "Oslo" }, "code": "aB1" } }
  ],
  "grade": { "*": "loose", "code": "exact" }
}
```

| Answer                                             | Right?                |
| -------------------------------------------------- | --------------------- |
| `{ "address": { "city": "OSLO" }, "code": "aB1" }` | yes                   |
| `{ "address": { "city": "Oslo" }, "code": "AB1" }` | no, the code is exact |

## For the whole model

### must

Fields where one mistake is too much, such as the action to take. A model that gets one of them wrong fails, even with 99
of 100 cases right.

```json part
{
  "cases": [
    { "input": "I want my money back", "expect": { "action": "refund", "reason": "Unhappy" } }
  ],
  "grade": { "reason": "filled" },
  "must": ["action"]
}
```

| Answer                                      | Right?                                |
| ------------------------------------------- | ------------------------------------- |
| `{ "action": "refund", "reason": "Asked" }` | yes                                   |
| `{ "action": "cancel", "reason": "Asked" }` | no, and the model fails because of it |

An answer that was cut off, refused or is not JSON makes its case wrong, but doesn't fail the model by itself. It holds no
wrong action, and `ask` tells your program that there is no answer.

### closed

Objects where nothing extra may be added, such as the details of an action. Everything inside them is closed too. `"*"` closes
the whole answer. It also holds in a case that doesn't mention the object: then the object has to be empty or missing.

```json part
{
  "cases": [
    {
      "input": "Where is order A7?",
      "expect": { "action": "track", "details": { "order": "A7" } }
    }
  ],
  "closed": ["details"]
}
```

| Answer                                                                | Right?                       |
| --------------------------------------------------------------------- | ---------------------------- |
| `{ "action": "track", "details": { "order": "A7" } }`                 | yes                          |
| `{ "action": "track", "details": { "order": "A7" }, "sure": true }`   | yes, that isn't in `details` |
| `{ "action": "track", "details": { "order": "A7", "refund": true } }` | no, a made-up detail         |

## For one place in one case

Write a `$` rule in place of a value. If two rules stand together, both must hold.

### $any and $none

`$any`: something is there. `$none`: nothing is there. Missing, `null`, empty text and an empty list are all nothing.

```json part
{
  "cases": [
    { "input": "Ring Ana", "expect": { "title": { "$any": true }, "due": { "$none": true } } }
  ]
}
```

| Answer                                    | Right?         |
| ----------------------------------------- | -------------- |
| `{ "title": "Call Ana", "due": "" }`      | yes            |
| `{ "title": "", "due": null }`            | no, no title   |
| `{ "title": "Call Ana", "due": "today" }` | no, a due date |

### $oneOf and $not

`$oneOf`: any of these is right. `$not`: anything but this is right, also nothing at all.

```json part
{
  "cases": [
    {
      "input": "Fix the shelf in the office",
      "expect": { "topic": { "$oneOf": ["work", "office"] }, "kind": { "$not": "question" } }
    }
  ]
}
```

| Answer                                    | Right?          |
| ----------------------------------------- | --------------- |
| `{ "topic": "office", "kind": "bug" }`    | yes             |
| `{ "topic": "home", "kind": "bug" }`      | no, wrong topic |
| `{ "topic": "work", "kind": "question" }` | no, wrong kind  |

`$not` alone lets a missing field through. To want something, but not this, write both:

```json part
{
  "cases": [{ "input": "Fix the printer", "expect": { "topic": { "$any": true, "$not": "home" } } }]
}
```

| Answer                | Right?              |
| --------------------- | ------------------- |
| `{ "topic": "work" }` | yes                 |
| `{ "topic": null }`   | no, nothing there   |
| `{ "topic": "home" }` | no, the wrong topic |

### $new

A new name. It has to be filled in, and it must not be one of the names you list. Capitals, spaces and end punctuation don't
make a name new.

```json part
{
  "cases": [
    {
      "input": "Learn to bake bread",
      "expect": { "action": "create_topic", "topic": { "$new": ["Work", "Home"] } }
    }
  ]
}
```

| Answer                                            | Right?                |
| ------------------------------------------------- | --------------------- |
| `{ "action": "create_topic", "topic": "Baking" }` | yes                   |
| `{ "action": "create_topic", "topic": "House" }`  | yes, see below        |
| `{ "action": "create_topic", "topic": "home" }`   | no, it exists already |
| `{ "action": "create_topic", "topic": "" }`       | no, there is no name  |

`$new` compares names, not meanings. It can't know that "House" is your "Home". Add such words to the list if they come up.

### $has

Text that contains this. Capitals don't matter. With `loose`, a number is read as text.

```json part
{ "cases": [{ "input": "Buy oat milk", "expect": { "title": { "$has": "milk" } } }] }
```

| Answer                       | Right?      |
| ---------------------------- | ----------- |
| `{ "title": "Get Milk" }`    | yes         |
| `{ "title": "Go shopping" }` | no, no milk |

### $near

A number close to this one. `[10, 0.5]` means from 9.5 to 10.5.

```json part
{ "cases": [{ "input": "About ten kilos", "expect": { "weight": { "$near": [10, 0.5] } } }] }
```

| Answer               | Right?      |
| -------------------- | ----------- |
| `{ "weight": 10.5 }` | yes         |
| `{ "weight": 11 }`   | no, too far |

## Lists

A list has to hold the items you wrote, in any order. An item that is missing, or was not expected, is one mistake.

```json part
{
  "cases": [
    {
      "input": "The page stays white, and I was charged twice",
      "expect": { "items": [{ "kind": "bug" }, { "kind": "billing" }] }
    }
  ]
}
```

| Answer                                                                            | Right?                 |
| --------------------------------------------------------------------------------- | ---------------------- |
| `{ "items": [{ "kind": "billing" }, { "kind": "bug" }] }`                         | yes, the order is free |
| `{ "items": [{ "kind": "bug" }] }`                                                | no, one is missing     |
| `{ "items": [{ "kind": "bug" }, { "kind": "billing" }, { "kind": "question" }] }` | no, one is made up     |

Where you expect an empty list, `[]` has to be there. With `loose` it may also be missing or `null`.

### $includes

At least these items. More are fine.

```json part
{ "cases": [{ "input": "A red bike", "expect": { "tags": { "$includes": ["bike"] } } }] }
```

| Answer                        | Right?      |
| ----------------------------- | ----------- |
| `{ "tags": ["red", "bike"] }` | yes         |
| `{ "tags": ["red"] }`         | no, no bike |

### $ordered

Exactly these items, in this order.

```json part
{
  "cases": [
    { "input": "First wash, then dry", "expect": { "steps": { "$ordered": ["wash", "dry"] } } }
  ]
}
```

| Answer                         | Right?          |
| ------------------------------ | --------------- |
| `{ "steps": ["wash", "dry"] }` | yes             |
| `{ "steps": ["dry", "wash"] }` | no, wrong order |

## Plain text answers

When every `expect` is one single value, such as a label, a number, `true` or `null`, the model is asked for plain text and not
for JSON. The answer is then compared loosely.

```json part
{
  "cases": [
    { "input": "I was charged twice", "expect": "billing" },
    { "input": "The app is down", "expect": { "$oneOf": ["tech", "support"] } }
  ]
}
```

| Answer to case 2     | Right?                |
| -------------------- | --------------------- |
| `Tech.`              | yes                   |
| `support`            | yes                   |
| `This is about tech` | no, it is not a label |

## Answers that must be wrong

Is your check strict enough? Write an answer that must fail under `wrong`. If it passes, the tool tells you before you pay
for anything.

```json part
{
  "cases": [
    {
      "input": "Where is order A7?",
      "expect": { "action": "track", "order": "A7" },
      "wrong": [
        { "action": "refund", "order": "A7" },
        { "action": "track", "order": null }
      ]
    }
  ]
}
```

| Answer                                 | Right?           |
| -------------------------------------- | ---------------- |
| `{ "action": "track", "order": "A7" }` | yes              |
| `{ "action": "track", "order": null }` | no, as you wrote |

## When no answer counts

An answer that was cut off, refused or is not JSON makes the case wrong. The report counts these apart, because a cut-off
answer is often a setting to change and not a bad model. Words around the JSON are fine, and so is JSON in a code block. Two
different objects are no answer, because the tool would have to guess.
