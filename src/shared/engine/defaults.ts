import { dict, isChoice, isQuestion } from '@shared/helper';
import { walkElements } from '@shared/model/form-tree';
import type { ElementDefinition, FormDefinition } from '@shared/model/form.model';
import type { FieldValue, ValuesMap } from '@shared/model/values.model';
import { defaultAnswer } from './default-answer';
import { evalExpression, expressionReferences, MAX_COMPUTED_TEXT } from './expression/evaluator';
import { choiceValueFromLabels, templateValues } from './expression/template';

/** An element with a default and the field ids that default reads (empty for a static one). */
interface Candidate {
  el: ElementDefinition;
  refs: ReadonlySet<string>;
}

export interface SettleOptions {
  /** Fields that keep their value, such as answers the respondent edited or restored ones. */
  locked?: (id: string) => boolean;
  /**
   * The fields whose value changed since the last settle: only defaults reading them (directly
   * or through other defaults) are evaluated again. Without it, every default is evaluated.
   */
  changed?: Iterable<string>;
  /**
   * A copied answer as a text question shows it, e.g. labels joined or a date in the locale.
   * Without it the answer is copied as is.
   */
  asText?: (source: ElementDefinition, value: FieldValue) => FieldValue;
}

const candidatesByForm = new WeakMap<FormDefinition, Candidate[]>();

/** The elements of `form` with a default and what each reads, computed once per form object. */
function candidatesOf(form: FormDefinition): Candidate[] {
  let candidates = candidatesByForm.get(form);
  if (candidates) return candidates;
  candidates = [];
  walkElements(form, (el) => {
    const dv = 'defaultValue' in el && el.defaultValue;
    if (!dv) return;
    const refs =
      dv.kind === 'static'
        ? []
        : dv.kind === 'fromField'
          ? [dv.fieldId]
          : safeReferences(dv.expression);
    candidates.push({ el, refs: new Set(refs) });
  });
  candidatesByForm.set(form, candidates);
  return candidates;
}

function safeReferences(expression: string): string[] {
  try {
    return expressionReferences(expression);
  } catch {
    return [];
  }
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
  { locked = () => false, changed, asText }: SettleOptions = {},
): ValuesMap {
  const out = Object.assign(dict<FieldValue>(), values);
  const candidates = candidatesOf(form).filter(({ el }) => !locked(el.id));
  let dirty: ReadonlySet<string> | null = changed ? new Set(changed) : null;

  for (let pass = 0; pass <= candidates.length && (!dirty || dirty.size > 0); pass++) {
    const display = templateValues(out, form.elements);
    const next = new Set<string>();
    for (const { el, refs } of candidates) {
      if (dirty && ![...refs].some((id) => dirty!.has(id))) continue;
      const value = evalDefault(form, el, display, asText);
      if (equalValues(out[el.id] ?? null, value)) continue;
      out[el.id] = value;
      next.add(el.id);
    }
    dirty = next;
  }
  return out;
}

/**
 * The default of `el` in its answer format (see `defaultAnswer`): one that does not fit is
 * left empty, so it never shows an error the respondent did not cause.
 */
function evalDefault(
  form: FormDefinition,
  el: ElementDefinition,
  display: ValuesMap,
  asText: SettleOptions['asText'],
): FieldValue {
  const value = rawDefault(form, el, display, asText);
  return isQuestion(el) ? defaultAnswer(el, value) : value;
}

/**
 * Dynamic defaults see choice answers as option labels (option ids are unique per element).
 * Choice targets map the result back to their own ids. A default fills an empty answer, so it
 * reads its own answer as empty: otherwise each evaluation would build on the last one.
 */
function rawDefault(
  form: FormDefinition,
  el: ElementDefinition,
  display: ValuesMap,
  asText: SettleOptions['asText'],
): FieldValue {
  const dv = 'defaultValue' in el && el.defaultValue;
  if (!dv) return null;
  if (dv.kind === 'static') return dv.value ?? null;
  const values = Object.assign(dict<FieldValue>(), display, { [el.id]: null });
  let value: FieldValue;
  if (dv.kind === 'fromField') {
    value = values[dv.fieldId] ?? null;
    if (isTooLong(value)) return null;
    const source = form.elements[dv.fieldId];
    if (source && asText && (el.type === 'text' || el.type === 'longText')) {
      value = asText(source, value);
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
