# FormMaker Import Schema (`form.json`)

Authoritative validator: `formDefinitionSchema` in `src/shared/schemas/form.ts` (element, condition,
default-value and validation schemas live next to it in `src/shared/schemas/`). Import a
`FormDefinition` via `parseFormData(json)`, the import dialog, or `POST /api/forms/import` (which
assigns a new `id`). All objects are **strict**: unknown keys are rejected, not stripped. Missing
optionals are defaulted. `ownerId` / `owner` are dropped on import. All ids are plain strings (any
unique value).

Complete, importable example: [`example.json`](example.json) (every element type and setting).

## Top level

```jsonc
{
  "id": "string",          // required
  "name": "string",        // optional
  "description": "string", // optional, Markdown
  "version": 1,            // required number
  "schemaVersion": 2,      // literal, must be 2
  "createdAt": "…",        // required ISO string
  "updatedAt": "…",        // required ISO string
  "settings": { … },       // required
  "pages": [ … ],          // required, ordered
  "elements": { … }        // required, element id → element
}
```

### Document structure

The form is a flat element map plus a tree of ids:

- `pages[].children` lists the ids of the page's top-level elements, in display order.
- A `group` element lists its own `children` the same way (groups nest recursively).
- Every element is stored under its own id: `"elements": { "q_name": { "id": "q_name", … } }`.

The validator rejects an element stored under another key, a child id that does not exist, an
element listed more than once, an element no page reaches (including groups in a cycle), and
duplicate page ids.

```jsonc
{
  "pages": [{ "id": "p1", "title": "Contact", "children": ["q_name", "grp_addr"] }],
  "elements": {
    "q_name": { "id": "q_name", "type": "text", "label": "Name" },
    "grp_addr": { "id": "grp_addr", "type": "group", "label": "Address", "children": ["q_city"] },
    "q_city": { "id": "q_city", "type": "text", "label": "City" },
  },
}
```

### `settings` (FormSettings)

| key              | type                       | default      | notes                                                              |
| ---------------- | -------------------------- | ------------ | ------------------------------------------------------------------ |
| `name`           | string                     | –            | overrides form name                                                |
| `submitLabel`    | string                     | –            | button text                                                        |
| `showProgress`   | bool                       | –            | progress bar                                                       |
| `allowBack`      | bool                       | –            | back-navigation                                                    |
| `navigation`     | `'linear'\|'free'\|'auto'` | **required** | linear=strict order, free=jump via progress, auto=skip gated pages |
| `enableAutoSave` | bool                       | –            | local autosave                                                     |

### `pages` (PageDefinition[])

| key           | type           | notes                               |
| ------------- | -------------- | ----------------------------------- |
| `id`          | string         | required, unique                    |
| `title`       | string         | required                            |
| `subtitle`    | string         | default `''`                        |
| `enabledWhen` | ConditionGroup | optional; false ⇒ page auto-skipped |
| `children`    | string[]       | element ids, default `[]`           |

## Element common base

Every element: `id`, `type`, `label` (required); `description` (default `''`, Markdown),
`width` (default 1), `enabledWhen` (optional ConditionGroup).
**Questions** additionally have `required` (default false), `validations` (default []),
`readonly` (default false), `defaultValue` (default null).

- `width` = fraction of the row in twelfths: `n/12` (`1/12`…`12/12`), default `1` = full row.
  Write thirds as `0.3333333333333333` (the builder's `4/12`).
- `label`, `description`, `placeholder`, validation `message`s support **piping**:
  `{{fieldId}}` or `{{fieldId | filter[:arg]}}`. Filters: `upper`, `lower`, `trim`,
  `title`, `number[:digits]`, `currency[:USD]`, `date`.
- Labels and descriptions render Markdown (HTML escaped).
- References (pipes, conditions, `fromField`, expressions) may point at elements on later pages.
  They are **not** checked on import: an unknown id simply resolves to empty (`null`).

## Types

`type` ∈ `text | longText | number | date | time | dateTime | boolean | choice | dropdown |
multiChoice | scale | file | signature` (13 question types), plus layout `group | section | textdisplay`.

| type                              | extra (required)                             | extra (optional)                                              | value stored                    |
| --------------------------------- | -------------------------------------------- | ------------------------------------------------------------- | ------------------------------- |
| `text`                            | –                                            | `inputType`: `text\|email\|url\|phone\|number`; `placeholder` | string                          |
| `longText`                        | –                                            | `rows`; `placeholder`                                         | string                          |
| `number`                          | –                                            | `step`, `unit`, `decimals`; `placeholder`                     | number                          |
| `date`                            | –                                            | `placeholder`                                                 | string (ISO `yyyy-MM-dd`)       |
| `time`/`dateTime`                 | –                                            | `timeInterval` (default 1 min); `placeholder`                 | string (ISO `HH:mm` / ISO)      |
| `boolean`                         | –                                            | –                                                             | boolean                         |
| `choice`/`dropdown`/`multiChoice` | `options`                                    | –                                                             | option id (`multiChoice` → ids) |
| `scale`                           | `min`, `max`, `step`, `minLabel`, `maxLabel` | –                                                             | number                          |
| `file`                            | –                                            | `accept`, `multiple`                                          | FileValue[]                     |
| `signature`                       | –                                            | –                                                             | SignatureValue                  |
| `section`                         | –                                            | –                                                             | –                               |
| `textdisplay`                     | –                                            | –                                                             | –                               |
| `group`                           | –                                            | `children` (default `[]`), `collapsible`, `defaultValue`      | –                               |

`section` is a heading (its `label`) with an optional `description`. `textdisplay` is a static
Markdown block (uses `label`). A `scale` must give between 1 and the maximum number of steps.

### choice `options` (choice/dropdown/multiChoice)

```jsonc
{ "id": "string", "label": "string" }
```

The stored answer is the option **id** (a list of ids for `multiChoice`). Conditions, static
defaults and custom validations work with ids; expression defaults see the option **labels**
(see below). Giving options ids that also occur in their labels (`"knight"` /
`"🛡️ Knight"`) lets `contains(q_class, 'knight')` work in both places.

### `timeInterval` (time/dateTime, optional)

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

Dynamic defaults (`expression`, `fromField`) keep updating while the field has not been edited, so
a `readonly` field with an expression default is a live calculated field (totals, scores). They see
choice answers as option labels; a choice target maps the result back to its own option ids.

`FieldValue`: `string | number | boolean | string[] | FileValue[] | SignatureValue | null`.
`FileValue`: `{name, size, mimeType, dataUrl?}`.
`SignatureValue`: `{dataUrl, width, height, mimeType:"image/png"}` (import only as static).

## Conditions (`enabledWhen` on pages and elements)

`ConditionGroup` = `{ logic: "all"|"any", conditions: Condition[], groups: ConditionGroup[] }`
(groups = nested AND/OR; empty group ⇒ always true).

`Condition`:

```jsonc
{
  "fieldId":   "q_other",                       // referenced element id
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

Each rule: `id` (required, unique within element), `rule`, optional `message`
(pipable, default `"This value is invalid"`). Per-rule payload:

| rule                                     | payload                                                              |
| ---------------------------------------- | -------------------------------------------------------------------- |
| `required`                               | – (redundant with `required:true`, but lets you set a message)       |
| `minLength` `maxLength`                  | `value` = number                                                     |
| `minCount` `maxCount`                    | `value` = number                                                     |
| `min` `max`                              | `value` = number                                                     |
| `between`                                | `value`, `valueTo` = numbers                                         |
| `pattern`                                | `pattern` = regex source                                             |
| `email` `url` `phone` `integer` `number` | –                                                                    |
| `dateMin` `dateMax`                      | `value` = date string                                                |
| `minFiles` `maxFiles` `fileSizeMaxMb`    | `value` = number (MB for fileSize)                                   |
| `fileType`                               | `accept` = comma list of extensions or MIME, e.g. `".pdf,image/png"` |
| `custom`                                 | `expression`, see below                                              |

A `custom` expression passes when it returns `true` or `null`. A non-empty string result is the
failure message (build it with `msg(…)`, which joins its arguments with spaces); any other result
fails with `message`. Custom expressions see the raw answers, so choice answers are option ids.
They run in the runner and again on the server when a submission arrives.

```jsonc
{
  "id": "v_guess",
  "rule": "custom",
  "expression": "if(q_guess == 7, true, if(q_guess < 7, msg('Too low!'), msg('Too high!')))",
}
```

## Expression engine (default values + custom validations)

Operators: `+ - * / % ^` , comparisons `== != ~= < <= > >=`, logic `&& || !`.
Functions: `sum avg min max count round floor ceil abs concat length lower upper trim
replace toText contains startsWith endsWith matches isEmpty isNotEmpty if coalesce now
dateDiff yearsBetween msg required`. Identifiers = field ids (null when empty).

- `~=` = loose case-insensitive equality.
- Arithmetic with `null` gives `null`: wrap optional fields in `coalesce(q_x, 0)`.
- `contains` on a list matches against the comma-joined items, case-insensitively.
- `matches(x, re)` tests a regex case-insensitively.

Rules of thumb: choose simple unique `id`s, list every element exactly once in a page's or
group's `children`, keep `schemaVersion: 2`, and give every `choice`/`dropdown`/`multiChoice`
at least one option.
