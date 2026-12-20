import { dict, isChoice, isQuestion, isReadonlyQuestion } from '@shared/helper';
import { walkElements } from '@shared/model/form-tree';
import type { ElementDefinition, FormDefinition } from '@shared/model/form.model';
import type { Lang } from '@shared/model/lang';
import type { FieldValue, ValuesMap } from '@shared/model/values.model';
import { answerAsText } from './as-text';
import { defaultAnswer } from './default-answer';
import { evalExpression, MAX_COMPUTED_TEXT } from './expression/evaluator';
import { choiceValueFromLabels, templateValues } from './expression/template';
import { elementReferenceSites, referencedIds } from './references';
import { evaluateVisibility, type Visibility } from './visibility';

/** An element with a default and the field ids that default reads (empty for a static one). */
interface Candidate {
  el: ElementDefinition;
  refs: ReadonlySet<string>;
  /**
   * Defaults placed later in the form that read this one back (a reference cycle): this
   * default reads them as empty. Not in `refs`.
   */
  ignored: ReadonlySet<string>;
}

export interface SettleOptions {
  /** Fields that keep their value, such as answers the respondent edited or restored ones. */
  locked?: (id: string) => boolean;
  /**
   * The fields whose value changed since the last settle: only defaults reading them (directly
   * or through other defaults), or of one of them, are evaluated again. Without it, every
   * default is evaluated.
   */
  changed?: Iterable<string>;
  /** Language of copies into text questions, e.g. yes/no and dates (see `answerAsText`). */
  lang?: Lang;
  /**
   * The respondent's IANA time zone: zoned date-times, such as `now()`, become wall-clock
   * answers in it. Defaults to the zone of this process, which is right in the runner but not
   * on the server.
   */
  timeZone?: string;
  /** Hidden pages and elements: their answers read as empty, as in conditions. */
  hidden?: ReadonlySet<string>;
}

const candidatesByForm = new WeakMap<FormDefinition, Candidate[]>();

/**
 * The elements of `form` with a default and what each reads, computed once per form object.
 *
 * Defaults that read each other in a cycle would never settle, and could grow without bound
 * (`a = concat(b, b)`, `b = concat(a, a)`). So within a cycle an editable default reads the
 * readonly ones as empty, and otherwise a default reads those placed later in the form as
 * empty. What is left reads no cycle, so the result depends only on the other answers, never
 * on what the defaults held before. A readonly default always reads the editable answers it
 * refers to: the server takes those as sent, whatever their default would be, so the runner
 * must compute readonly answers from them the same way.
 */
function candidatesOf(form: FormDefinition): Candidate[] {
  const cached = candidatesByForm.get(form);
  if (cached) return cached;
  const found: { el: ElementDefinition; refs: ReadonlySet<string> }[] = [];
  walkElements(form, (el) => {
    if (!('defaultValue' in el && el.defaultValue)) return;
    const sites = elementReferenceSites(el).filter((s) => s.path[0] === 'defaultValue');
    found.push({ el, refs: new Set(referencedIds(sites)) });
  });
  const reach = reachableDefaults(found);
  // Editable defaults first, then readonly ones, each in form order.
  const rank = new Map(
    found.map(({ el }, index) => [el.id, (isReadonlyQuestion(el) ? found.length : 0) + index]),
  );
  const candidates = found.map(({ el, refs }): Candidate => {
    const ignored = new Set(
      [...reach.get(el.id)!].filter(
        (id) => rank.get(id)! > rank.get(el.id)! && reach.get(id)!.has(el.id),
      ),
    );
    return { el, refs: new Set([...refs].filter((id) => !ignored.has(id))), ignored };
  });
  candidatesByForm.set(form, candidates);
  return candidates;
}

/** Per default, the other defaults it reads, directly or through other defaults. */
function reachableDefaults(
  found: readonly { el: ElementDefinition; refs: ReadonlySet<string> }[],
): Map<string, Set<string>> {
  const refsOf = new Map(found.map(({ el, refs }) => [el.id, refs]));
  const reach = new Map<string, Set<string>>();
  for (const { el } of found) {
    const seen = new Set<string>();
    const stack = [...refsOf.get(el.id)!];
    while (stack.length > 0) {
      const id = stack.pop()!;
      const refs = refsOf.get(id);
      if (!refs || seen.has(id)) continue;
      seen.add(id);
      stack.push(...refs);
    }
    reach.set(el.id, seen);
  }
  return reach;
}

/**
 * `values` with the defaults of all fields that are not `locked` applied. Defaults may read
 * each other in any form order, so a default that changed makes those reading it evaluate
 * again, until nothing changes (bounded, in case of a reference cycle). With `changed`, only
 * the defaults that depend on those fields are evaluated; static ones only without it.
 *
 * Each default reads its own answer as empty, so evaluating it again gives the same result.
 * Returns a new map; `values` is left as is.
 */
export function settleDefaults(
  form: FormDefinition,
  values: ValuesMap,
  { locked = () => false, changed, hidden, lang = 'en', timeZone }: SettleOptions = {},
): ValuesMap {
  const out = Object.assign(dict<FieldValue>(), values);
  const candidates = candidatesOf(form).filter(({ el }) => !locked(el.id));
  let dirty: ReadonlySet<string> | null = changed ? new Set(changed) : null;

  for (let pass = 0; pass <= candidates.length && (!dirty || dirty.size > 0); pass++) {
    const read = Object.assign(dict<FieldValue>(), out);
    for (const id of hidden ?? []) delete read[id];
    const display = templateValues(read, form.elements);
    const next = new Set<string>();
    for (const { el, refs, ignored } of candidates) {
      if (dirty && !dirty.has(el.id) && ![...refs].some((id) => dirty!.has(id))) continue;
      const value = evalDefault(form, el, display, ignored, lang, timeZone);
      if (equalValues(out[el.id] ?? null, value)) continue;
      out[el.id] = value;
      next.add(el.id);
    }
    dirty = next;
  }
  return out;
}

export interface SettledForm {
  /** All answers, those of hidden questions included, with the defaults applied. */
  values: ValuesMap;
  /** Which pages and elements these answers show and hide. */
  visibility: Visibility;
}

/**
 * Applies the defaults and decides visibility together, as both runner and server must. Like
 * conditions, defaults read the answers of hidden questions as empty. As defaults can show or
 * hide questions and hiding one changes what defaults read, the two repeat until the shown
 * answers stay the same (bounded, for defaults and conditions that contradict each other).
 *
 * `previous` holds the shown answers the defaults last read (`visibility.values` of the last
 * result): then only defaults reading one that changed are evaluated, otherwise all of them.
 * `changed` and `hidden` of `options` are worked out here.
 *
 * Readonly answers derive from the editable ones alone: they start empty and are evaluated
 * every time. Several stable outcomes are possible when a readonly answer decides whether its
 * own source is shown, and the server gets no readonly answers to start from, so the runner
 * must not start from those it showed before either.
 */
export function settleForm(
  form: FormDefinition,
  values: ValuesMap,
  options: Omit<SettleOptions, 'changed' | 'hidden'> & { previous?: ValuesMap } = {},
): SettledForm {
  const { previous, ...settle } = options;
  const maxPasses = form.pages.length + Object.keys(form.elements).length + 1;
  const derived = candidatesOf(form)
    .map(({ el }) => el)
    .filter((el) => isReadonlyQuestion(el) && !settle.locked?.(el.id))
    .map((el) => el.id);
  let out = values;
  if (derived.length > 0) {
    const start = Object.assign(dict<FieldValue>(), values);
    for (const id of derived) start[id] = null;
    out = start;
  }
  let read = previous;
  for (let pass = 1; ; pass++) {
    const visibility = evaluateVisibility(form, out);
    let changed = read ? changedIds(read, visibility.values) : undefined;
    if (changed && pass === 1) changed = [...new Set([...changed, ...derived])];
    if ((changed && changed.length === 0) || pass > maxPasses) return { values: out, visibility };
    out = settleDefaults(form, out, { ...settle, changed, hidden: visibility.hidden });
    read = visibility.values;
  }
}

/** Ids whose value differs between `before` and `after`; a missing value counts as empty. */
export function changedIds(before: ValuesMap, after: ValuesMap): string[] {
  const ids = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...ids].filter((id) => !equalValues(before[id] ?? null, after[id] ?? null));
}

/**
 * The default of `el` in its answer format (see `defaultAnswer`): one that does not fit is
 * left empty, so it never shows an error the respondent did not cause.
 */
function evalDefault(
  form: FormDefinition,
  el: ElementDefinition,
  display: ValuesMap,
  ignored: ReadonlySet<string>,
  lang: Lang,
  timeZone: string | undefined,
): FieldValue {
  const value = rawDefault(form, el, display, ignored, lang);
  return isQuestion(el) ? defaultAnswer(el, value, timeZone) : value;
}

/**
 * Dynamic defaults see choice answers as option labels (option ids are unique per element).
 * Choice targets map the result back to their own ids. A default fills an empty answer, so it
 * reads its own answer as empty: otherwise each evaluation would build on the last one. For
 * the same reason it reads the `ignored` ones of a reference cycle as empty.
 */
function rawDefault(
  form: FormDefinition,
  el: ElementDefinition,
  display: ValuesMap,
  ignored: ReadonlySet<string>,
  lang: Lang,
): FieldValue {
  const dv = 'defaultValue' in el && el.defaultValue;
  if (!dv) return null;
  if (dv.kind === 'static') return dv.value ?? null;
  const values = Object.assign(dict<FieldValue>(), display, { [el.id]: null });
  for (const id of ignored) values[id] = null;
  let value: FieldValue;
  if (dv.kind === 'fromField') {
    value = values[dv.fieldId] ?? null;
    if (isTooLong(value)) return null;
    const source = form.elements[dv.fieldId];
    if (source && (el.type === 'text' || el.type === 'longText')) {
      value = answerAsText(source, value, lang);
      // Joining a list adds separators.
      if (isTooLong(value)) return null;
    }
  } else {
    try {
      value = evalExpression(dv.expression, values) as FieldValue;
    } catch {
      return null;
    }
    if (isTooLong(value)) return null;
  }
  return isChoice(el) ? choiceValueFromLabels(el, value) : value;
}

/**
 * Whether a computed value holds more text than a default may. Defaults can repeat what they
 * read and build on each other, so without a limit a small submission could make the server
 * compute and store any amount of text.
 */
function isTooLong(value: FieldValue): boolean {
  if (typeof value === 'string') return value.length > MAX_COMPUTED_TEXT;
  if (!Array.isArray(value)) return false;
  let length = 0;
  for (const item of value) if (typeof item === 'string') length += item.length;
  return length > MAX_COMPUTED_TEXT;
}

/** Answers keep their value object until it changes, so identity settles most checks. */
export function equalValues(a: FieldValue, b: FieldValue): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}
