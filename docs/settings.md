# Settings

## Every setting of a job

| Setting        | What it is                                                                           |
| -------------- | ------------------------------------------------------------------------------------ |
| `instructions` | What the model is told                                                               |
| `cases`        | A list of `input` and `expect`, or the name of a JSON file in the folder of the job  |
| `models`       | The models to compare, as `"company:model"`                                          |
| `grade`        | How fields count. See [Rules](rules.md)                                              |
| `must`         | Fields where one mistake fails the model                                             |
| `closed`       | Objects that may hold nothing you didn't write                                       |
| `pass`         | The share of cases a model has to get fully right: 0.9 unless you change it          |
| `repeat`       | How often each case is asked: 1 unless you change it. It shows how steady a model is |
| `schema`       | A JSON Schema for the answer                                                         |
| `maxTokens`    | The longest answer allowed, thinking included: 2000 unless you change it             |
| `providers`    | Services that are not built in. See [Add a model](add-a-model.md)                    |
| `fixes`        | Corrections in code, only in `job.ts`                                                |

A model can have settings of its own. See
[one name for every company](companies.md#one-name-for-every-company).
