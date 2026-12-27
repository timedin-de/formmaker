# FormMaker Import Schema (`form.json`)

Authoritative validator: `importFormSchema` in `src/shared/schemas/form.ts`, used by
`parseFormData(json)`. (Stored forms go through `formDefinitionSchema`, which only accepts
generated element ids.) Every object is strict: an unknown key is an error. Missing
optional keys get their defaults. `ownerId` / `owner` are dropped on import. Element ids
are plain strings too, but to be referenced from both expressions and `{{…}}` pipes an id
must start with a letter, consist of letters, digits and `_` (`first_name`) and not be one
of `true`, `false`, `null`, `and`, `or`, `not`, which expressions read as keywords. In
`first-name` the `-` is a minus. Page, option and validation rule ids are plain strings
(any unique value). A complete, valid example is [`example.json`](example.json) (a server
test imports it).

Import gives the form, every page and every element a fresh generated id, so the ids in the
file only have to be unique and consistent within it. Every reference to an element moves
along: `children`, conditions, `defaultValue.fromField`, field names in expressions and
`{{…}}` pipes. Option and validation rule ids are kept. An element id that cannot be a name in
an expression (e.g. `1` or `true`) is still accepted, but expressions cannot refer to it. An
expression that cannot be parsed rejects the import (422).

Import holds every attribute to the limits of the builder's own endpoints and answers 422 with
the path of each one that breaks them:

- At most 10,000 characters for `subtitle`, `description`, rule `pattern` and expressions (in
  rules and defaults), 200 for the form `name` and page `title`s, 100 for `minLabel` and
  `maxLabel`, 20 for `unit`, 1,000 for every other text (element and option `label`s,
  `placeholder`, rule `message` and `accept`).
- `rows` is a whole number from 1 to 100, `step` is greater than 0.
- `createdAt` and `updatedAt` are full ISO date-times in UTC (`2026-01-01T00:00:00.000Z`).
- Option ids and validation rule ids are unique within their element.

## Top level

```jsonc
{
  "id": "string",           // required
  "name": "string",         // optional; the list shows "Untitled form (date)" without one
  "status": "draft",        // optional, not exported; ignored on import (imports are always drafts)
  "schemaVersion": 2,       // literal, must be 2
  "createdAt": "…",         // required ISO date-time
  "updatedAt": "…",         // required ISO date-time
  "pages": [ … ],           // PageDefinition[], in order
  "elements": { "<id>": … } // every element, keyed by its id
}
```

The document must be a tree: each element is stored under its own id and listed by exactly
one page or group (`children`), every listed id exists, and page ids are unique.

### `pages` (PageDefinition[])

| key           | type           | notes                                    |
| ------------- | -------------- | ---------------------------------------- |
| `id`          | string         | required, unique                         |
| `title`       | string         | required, Markdown                       |
| `subtitle`    | string         | default `''`, Markdown                   |
| `enabledWhen` | ConditionGroup | optional; false ⇒ the page is skipped    |
| `children`    | string[]       | ids of the page's root elements in order |

## Element common base

Every element: `id`, `type`, `label` (required); `description` (default `''`, Markdown),
`width` (default 1), `enabledWhen` (optional ConditionGroup).
**Questions** additionally have `required` (default false), `validations` (default []),
`readonly` (default false), `defaultValue` (default null). A `readonly` question cannot
be `required` or have validation rules: the schema rejects that combination, because the
runner disables the field and the respondent cannot fix the value.

- A `readonly` question always holds its `defaultValue`, computed from the other answers. The
  server computes it on submit and stores the result; a submission that sends a value for a
  readonly question is rejected with 400. Drafts don't keep readonly answers. The runner sends
  its language and time zone with the submission, so the server writes copies into text
  (yes/no, dates) and clock defaults such as `now()` as the respondent saw them; `now()` is
  taken at submit time.

- `width` = 12-column fraction: `n/12` (`1/12`…`12/12`), default `1` = full row.
- `label`, `description`, `placeholder`, validation `message`s support **piping**:
  `{{fieldId}}` or `{{fieldId | filter[:arg]}}`. Filters: `upper`, `lower`, `trim`,
  `title`, `number[:digits]`, `currency[:USD]`, `date`. Reference existing fields only.
- `description` renders Markdown (HTML escaped).
- Back-references from a _later_ element are allowed.

## Types

`type` ∈ `text | longText | number | date | time | dateTime | boolean | choice | dropdown | multiChoice | scale | file | signature` (13), plus layout `group | section | textdisplay`.

| type                              | extra (required)               | extra (optional)                                              | value stored                            |
| --------------------------------- | ------------------------------ | ------------------------------------------------------------- | --------------------------------------- |
| `text`                            | –                              | `inputType`: `text\|email\|url\|phone\|number`; `placeholder` | string                                  |
| `longText`                        | –                              | `rows`; `placeholder`                                         | string                                  |
| `number`                          | –                              | `step`, `unit`; `placeholder`                                 | number                                  |
| `date`                            | –                              | –                                                             | string (ISO `yyyy-MM-dd`)               |
| `time`/`dateTime`                 | `timeInterval` (default 1 min) | –                                                             | string (ISO `HH:mm` / ISO)              |
| `boolean`                         | –                              | –                                                             | boolean                                 |
| `choice`/`dropdown`/`multiChoice` | `options`                      | –                                                             | option id (`multiChoice` → option id[]) |
| `scale`                           | `min`, `max`, `step` (numbers) | `minLabel`, `maxLabel`                                        | number                                  |
| `file`                            | –                              | – (count: `maxFiles` rule, types: `fileType` rule)            | FileValue[]                             |
| `signature`                       | –                              | –                                                             | SignatureValue                          |
| `section`                         | –                              | –                                                             | –                                       |
| `textdisplay`                     | –                              | –                                                             | –                                       |
| `group`                           | –                              | `children` (default []), `collapsible`, `defaultValue`        | –                                       |

- `textdisplay` is a static Markdown block (uses `label`); use one at the start of a form
  as its introduction.
- `group` lists its elements by id in `children`; they may be groups again.
- A number answer must lie on its `step`, counted from the `min` rule (else from 0).
- A scale must offer 1 to 11 values from `min` to `max` in `step`s.

### choice `options` (choice/dropdown/multiChoice)

```jsonc
{ "id": "string", "label": "string" }
```

The answer is the option's `id` (a list of ids for `multiChoice`), so conditions and static
defaults use option ids as well.

### `timeInterval` (time/dateTime)

Granularity of the native time picker — the `step` in seconds is `value × multiplier`.

```jsonc
{ "value": 15, "multiplier": "60" } // every 15 minutes
```

`value` = whole number ≥ 1, `multiplier` ∈ `"1"` (seconds) | `"60"` (minutes) | `"3600"` (hours).
Missing on import ⇒ `{ "value": 1, "multiplier": "60" }`.

### `defaultValue` (DefaultValueDef, default null)

```jsonc
{ "kind": "static",     "value": <FieldValue> }                      // field initial value
{ "kind": "expression", "expression": "concat('Order #', q_id)" }    // computed via expression engine
{ "kind": "fromField",  "fieldId": "q_other" }                       // copy another field's value
```

A group may take `fromField` from another group with the same number of children; its
children then copy their counterparts.

Defaults may read each other in any order. Where they read each other in a cycle, a default
reads those that come later in the cycle as empty: editable questions come before `readonly`
ones, wherever they are placed, and form order decides within each kind. An expression or copy
that gives more than 100,000 characters of text, or reads a multiple choice answer whose
labels add up to more, leaves the question empty.

`FieldValue`: `string | number | boolean | string[] | FileValue[] | SignatureValue | null`.
`FileValue`: `{name, size, mimeType, dataUrl?}`.
`SignatureValue`: `{dataUrl, width, height, mimeType:"image/png"}` (import only as static).

## Conditions (`enabledWhen` of elements and pages)

`ConditionGroup` = `{ logic: "all"|"any", conditions: Condition[], groups: ConditionGroup[] }`
(groups nest AND/OR; an empty group ⇒ always true).

`Condition`:

```jsonc
{
  "fieldId":   "q_other",                       // id of an existing element
  "fieldType": "text",                          // optional hint
  "operator":  "<op>",
  "operand":   { "kind": "literal", "value": "x" | 5 | true | ["a", "b"] | null }
            |  { "kind": "field", "fieldId": "q_x" },   // compare against another field
  "operandTo": { … },                            // only for `between` (upper bound)
}
```

A list literal (items: string | number | boolean) is the operand of `in` / `notIn`, and of
`eq` / `contains` on a multi-choice question, whose answer is a list of option ids.

| operator                 | needs                  | semantics                                                                     |
| ------------------------ | ---------------------- | ----------------------------------------------------------------------------- |
| `eq` `neq`               | `operand`              | equal / not equal (case-insensitive); a list equals exactly the same items    |
| `gt` `gte` `lt` `lte`    | `operand`              | numeric compare (falls back to string compare)                                |
| `contains` `notContains` | `operand`              | substring (case-insensitive); a list operand: the answer has all of its items |
| `startsWith` `endsWith`  | `operand`              | string prefix/suffix                                                          |
| `isEmpty` `isNotEmpty`   | –                      | empty check (null/''/empty array)                                             |
| `in` `notIn`             | `operand` (list)       | any / none of the answer's items (a single value is one item) is in the list  |
| `between`                | `operand`, `operandTo` | operand ≤ value ≤ operandTo                                                   |

The builder only offers operators that fit the tested question: multi-choice gets `eq` `neq`
`contains` `notContains` `in` `notIn` `isEmpty` `isNotEmpty`; choice and dropdown get `eq` `neq`
`in` `notIn` `isEmpty` `isNotEmpty`.

## Validation rules (`validations`, ValidationRule[])

Each rule: `id` (required, unique within element), `rule`, optional `message` (pipable,
`{detail}` is the limit; without it the runner shows a built-in message in the respondent's
language). A question is made required with its `required` flag, not with a rule.

| rule                                     | payload                                                              |
| ---------------------------------------- | -------------------------------------------------------------------- |
| `minLength` `maxLength`                  | `value` = number                                                     |
| `minCount` `maxCount`                    | `value` = number                                                     |
| `min` `max`                              | `value` = number                                                     |
| `between`                                | `value`, `valueTo` = numbers                                         |
| `pattern`                                | `pattern` = regex source                                             |
| `email` `url` `phone` `integer` `number` | –                                                                    |
| `dateMin` `dateMax`                      | `value` = date string                                                |
| `minFiles` `maxFiles` `fileSizeMaxMb`    | `value` = number (MB for fileSize)                                   |
| `fileType`                               | `accept` = comma list of extensions or MIME, e.g. `".pdf,image/png"` |
| `custom`                                 | `expression` = boolean expression; string result = failure message   |

Which rules a question type offers: `ValidationsByQuestionType` in
`src/shared/model/validation.model.ts`.

## Expression engine (default values + custom validations)

Operators: `+ - * / % ^` , comparisons `== != ~= < <= > >=`, logic `&& || !`.
Functions: `sum avg min max count round floor ceil abs concat length lower upper trim
replace toText contains startsWith endsWith matches isEmpty isNotEmpty if coalesce now
dateDiff msg required`, written exactly like this (case-sensitive). A default
whose expression cannot be evaluated (syntax error, unknown function) stays empty.
`dateDiff(from, to, unit)` counts completed `"years"`, `"months"`, `"weeks"`, `"days"` (default),
`"hours"` or `"minutes"` and is negative when `to` is before `from`. Days and longer units ignore
the time of day, so an age is `dateDiff(birthday, now(), "years")`. The singular (`"year"`) works
too, any other unit is an error. Dates are ISO text such as `"2026-12-20"`, `"2026-12-20T10:00"`
or `now()`; with any other text the result is empty.
Identifiers = field ids (null when empty); they start with a letter or `_` and consist of
letters, digits and `_`, so `a-b` is a subtraction (`.` is reserved). `true`, `false`,
`null` and, in any case, `and`, `or`, `not` are keywords, not identifiers.
`{{…}}` pipes take the same names, except that they start with a letter and keywords are
names there. Generated ids look like `q_0a1b2c3d4e5f4a6b8c7d9e0f1a2b3c4d`.
`~=` = loose case-insensitive equality. A `custom` rule whose expression cannot be evaluated
(unknown function, `replace` result over 100,000 characters) counts as failed.

## Example

[`example.json`](example.json) uses every element type, rule kind and default kind, groups,
conditions on elements and pages, and piping. It is kept valid by
`src/server/forms/example-form.spec.ts`.

Rules of thumb: choose simple unique `id`s; reference only existing ids in pipes,
conditions, `defaultValue.fromField` / `expression` and validation `expression` / `message`;
keep `schemaVersion: 2`.
