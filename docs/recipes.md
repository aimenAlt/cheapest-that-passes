# Recipes

Four whole jobs to copy. Each is a `job.json` that works as it is. Change the instructions, the models and the cases to your
own. Two or three cases are here to show the form. Use 20 or more.

The models are only examples. [Companies](companies.md) has others. The words used under `grade` and the `$` rules are
explained in [Rules](rules.md).

## One label

Sort a message into one of a few groups. Each `expect` is plain text, so the model answers in plain text. Capitals and a full
stop at the end don't matter. Where two labels are fair, accept both.

```json label.json
{
  "instructions": "Choose one label for the message: billing, tech, sales or other. Answer with the label only.",
  "models": ["openai:gpt-6-luna", "google:gemini-3.5-flash-lite"],
  "maxTokens": 1000,
  "cases": [
    { "input": "The page stays white after I log in", "expect": "tech" },
    {
      "input": "I can't pay, the button does nothing",
      "expect": { "$oneOf": ["tech", "billing"] }
    },
    { "input": "What does the big plan cost?", "expect": "sales" }
  ]
}
```

| Answer to case 1        | Right?                 |
| ----------------------- | ---------------------- |
| `Tech.`                 | yes                    |
| `billing`               | no, the wrong label    |
| `It is a tech problem.` | no, not only the label |

`maxTokens` is much more than a label needs, because thinking counts too.

## A receipt

Read facts out of a text. The total may differ by a cent. The date has to be the same day. The shop's name may be written
with other capitals. A tip that isn't there must not be made up.

```json receipt.json
{
  "instructions": "Read the receipt. Answer with JSON: {\"shop\": the name, \"date\": as 2026-01-31, \"total\": a number, \"currency\": three letters, \"tip\": a number or null}.",
  "models": ["openai:gpt-6-luna", "anthropic:claude-haiku-5-5"],
  "cases": [
    {
      "input": "CAFE LUNA 13/03/2026 2 coffee 7.00 1 cake 4.50 TOTAL EUR 11.50",
      "expect": {
        "shop": "Cafe Luna",
        "date": "2026-03-13",
        "total": { "$near": [11.5, 0.01] },
        "currency": "EUR",
        "tip": null
      }
    },
    {
      "input": "Book Corner, 2 April 2026. Atlas $30.00, tip $2.00, total $32.00",
      "expect": {
        "shop": "Book Corner",
        "date": "2026-04-02",
        "total": { "$near": [32, 0.01] },
        "currency": "USD",
        "tip": 2
      }
    }
  ],
  "grade": { "shop": "loose", "currency": "loose", "date": "time", "tip": "loose" }
}
```

| Answer                                                                                         | Right?                |
| ---------------------------------------------------------------------------------------------- | --------------------- |
| `{ "shop": "CAFE LUNA", "date": "2026-03-13", "total": 11.5, "currency": "eur", "tip": null }` | yes                   |
| `{ "shop": "Cafe Luna", "date": "2026-03-13", "total": 11.5, "currency": "EUR", "tip": 0 }`    | no, 0 is not "no tip" |
| `{ "shop": "Cafe Luna", "date": "2026-03-13", "total": 7, "currency": "EUR", "tip": null }`    | no, the wrong total   |

If 0 is fine for you too, write `"tip": { "$oneOf": [null, 0] }` in that case.

## An action

An assistant chooses what to do. A wrong action is serious, so it is under `must`. A made-up detail is a mistake, so
`arguments` is under `closed`. The reason may be in any words.

```json action.json
{
  "instructions": "Choose one action for the customer's message. track_order needs {\"order\"}. refund needs {\"order\", \"reason\"}. hand_over needs {} and is for everything else. Answer with JSON: {\"action\": the name, \"arguments\": {…}}.",
  "models": ["openai:gpt-6-luna", "mistral:mistral-5-nano"],
  "cases": [
    {
      "input": "Order A7 arrived broken. I want my money back.",
      "expect": { "action": "refund", "arguments": { "order": "A7", "reason": { "$any": true } } },
      "wrong": [{ "action": "refund", "arguments": { "order": "A7" } }]
    },
    {
      "input": "Where is A9?",
      "expect": { "action": "track_order", "arguments": { "order": "A9" } }
    },
    {
      "input": "Let me talk to a person",
      "expect": { "action": "hand_over", "arguments": {} }
    }
  ],
  "must": ["action"],
  "closed": ["arguments"]
}
```

| Answer                                                                                       | Right?               |
| -------------------------------------------------------------------------------------------- | -------------------- |
| `{ "action": "refund", "arguments": { "order": "A7", "reason": "It broke" } }`               | yes                  |
| `{ "action": "refund", "arguments": { "order": "A7", "reason": "It broke", "amount": 20 } }` | no, a made-up amount |
| `{ "action": "track_order", "arguments": { "order": "A7" } }`                                | no, the wrong action |

This checks what the model asks for. It doesn't check what your program then does.

## Reviews with subjects

Split a review into its points, and give each a subject that exists or a new one. The number of points counts, but not their
order. The name of a new subject is free, as long as it is new.

```json reviews.json
{
  "instructions": "List the points in the review. The subjects are Delivery and Quality. If none fits, make a new subject with a short name. Answer with JSON: {\"points\": [{\"subject\": the name, \"new\": true if you made the subject, \"feeling\": \"good\" or \"bad\", \"summary\": a few words}]}.",
  "models": ["openai:gpt-6-luna", "deepseek:deepseek-flash"],
  "cases": [
    {
      "input": "came a day early, but the smell is awful",
      "expect": {
        "points": [
          { "subject": "Delivery", "new": false, "feeling": "good", "summary": "A day early" },
          {
            "subject": { "$new": ["Delivery", "Quality"] },
            "new": true,
            "feeling": "bad",
            "summary": "Bad smell"
          }
        ]
      }
    },
    {
      "input": "the zip broke after two weeks",
      "expect": {
        "points": [
          { "subject": "Quality", "new": false, "feeling": "bad", "summary": "Broken zip" }
        ]
      }
    }
  ],
  "grade": { "points[].summary": "filled" }
}
```

| Answer to case 1                                                                                                                                                               | Right?                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| `{ "points": [{ "subject": "Smell", "new": true, "feeling": "bad", "summary": "Smells" }, { "subject": "Delivery", "new": false, "feeling": "good", "summary": "Early" }] }`   | yes                          |
| `{ "points": [{ "subject": "quality", "new": true, "feeling": "bad", "summary": "Smells" }, { "subject": "Delivery", "new": false, "feeling": "good", "summary": "Early" }] }` | no, "quality" exists already |
| `{ "points": [{ "subject": "Delivery", "new": false, "feeling": "good", "summary": "Early, but smells" }] }`                                                                   | no, one point is missing     |
