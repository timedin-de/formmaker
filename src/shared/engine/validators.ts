import { catchFn, has } from '@shared/helper';
import {
  intervalSeconds,
  type FileElement,
  type QuestionDefinition,
} from '@shared/model/form.model';
import type { ValidationRule, ValidationRuleType } from '@shared/model/validation.model';
import type { FieldValue } from '@shared/model/values.model';
import { anyIsoTime, localIsoDateTime, zonedIsoDateTime } from '@shared/schemas/answer';
import { evalExpression } from './expression/evaluator';
import { compileRegex, type Matcher } from './regex';

/** Failure id of a time or dateTime answer that is not a multiple of the element's interval. */
export const TIME_STEP_RULE_ID = '__timeStep__';

/**
 * What failed: a rule type, or a check of the question itself (`required` flag, number
 * `step`, time `timeStep`, an answer that is no option or has the wrong option count).
 */
export type ValidationFailureType =
  ValidationRuleType | 'required' | 'step' | 'timeStep' | 'option' | 'optionCount';

export interface ValidationFailure {
  ruleId: string;
  type: ValidationFailureType;
  /** Values for the type's built-in message, e.g. the limit as `detail`. */
  params: Record<string, string>;
  /** The form author's own message; without it the UI shows the type's built-in one. */
  message?: string;
}

/** A failed rule: its `detail` for the built-in message and the author's message, if any. */
type RuleFailure = { detail: string; message?: string } | null;

interface ValidationResult {
  valid: boolean;
  failures: ValidationFailure[];
}

/**
 * Validates a field value against the element's rules.
 * `allValues` carries the current form answers so custom expressions and
 * piped messages can reference other questions. With a `locale`, date
 * limits in messages are shown in that locale's format instead of ISO.
 * Custom expressions take local dates in the respondent's IANA `timeZone`,
 * by default the zone of this process.
 */
export function validateElementValue(
  element: QuestionDefinition,
  value: FieldValue,
  allValues: Readonly<Record<string, FieldValue>>,
  locale?: string,
  timeZone?: string,
): ValidationResult {
  const failures: ValidationFailure[] = [];
  const rules: ValidationRule[] = element.validations ?? [];

  if (element.required && isEmpty(value)) {
    failures.push({ ruleId: '__required__', type: 'required', params: {} });
  }

  if (has(element, 'options') && !isEmpty(value)) {
    if (Array.isArray(value) !== (element.type === 'multiChoice')) {
      failures.push({ ruleId: '__option__', type: 'optionCount', params: {} });
    }

    const picked = Array.isArray(value) ? value : [value];
    // Answers are option ids, matched exactly (no number/string coercion).
    const allowed = new Set(element.options.map((o) => o.id));
    if (picked.some((v) => typeof v !== 'string' || !allowed.has(v))) {
      failures.push({ ruleId: '__option__', type: 'option', params: {} });
    }
  }

  if (has(element, 'timeInterval') && typeof value === 'string' && !isEmpty(value)) {
    const seconds = stepSeconds(value);
    if (seconds !== null && seconds % intervalSeconds(element.timeInterval) !== 0) {
      // No params: the UI words the interval in its own unit.
      failures.push({ ruleId: TIME_STEP_RULE_ID, type: 'timeStep', params: {} });
    }
  }

  if (element.type === 'number' && typeof value === 'number') {
    const base = num(rules.find((r) => r.rule === 'min')?.value, 0);
    if (!onStep(value, base, element.step)) {
      const params = { detail: `${element.step}`, base: `${base}` };
      failures.push({ ruleId: '__step__', type: 'step', params });
    }
  }

  for (const rule of rules) {
    const failure = checkRule(rule, value, allValues, locale, timeZone);
    if (failure === null) continue;
    const { detail, message } = failure;
    failures.push({ ruleId: rule.id, type: rule.rule, params: { detail }, message });
  }

  return { valid: failures.length === 0, failures };
}

function checkRule(
  rule: ValidationRule,
  value: FieldValue,
  allValues: Readonly<Record<string, FieldValue>>,
  locale: string | undefined,
  timeZone: string | undefined,
): RuleFailure {
  // An empty answer only fails `required`, which the question's flag checks.
  if (isEmpty(value)) return null;

  switch (rule.rule) {
    case 'minLength':
    case 'minCount': {
      const min = num(rule.value, 0);
      const len = lengthOf(value);
      return len !== null && len < min ? fail(rule, `${min}`) : null;
    }
    case 'maxLength':
    case 'maxCount': {
      const max = num(rule.value, Infinity);
      const len = lengthOf(value);
      return len !== null && len > max ? fail(rule, `${max}`) : null;
    }
    case 'min': {
      const n = numericValue(value);
      const min = num(rule.value, -Infinity);
      return n !== null && n < min ? fail(rule, `${min}`) : null;
    }
    case 'max': {
      const n = numericValue(value);
      const max = num(rule.value, Infinity);
      return n !== null && n > max ? fail(rule, `${max}`) : null;
    }
    case 'between': {
      const n = numericValue(value);
      const lo = num(rule.value, -Infinity);
      const hi = num(rule.valueTo, Infinity);
      return n !== null && (n < lo || n > hi) ? fail(rule, `${lo}-${hi}`) : null;
    }
    case 'pattern': {
      if (typeof value !== 'string' || value === '') return null;
      let re: Matcher;
      try {
        re = compileRegex(rule.pattern ?? '');
      } catch {
        return null;
      }
      return re.test(value) ? null : fail(rule, rule.pattern);
    }
    case 'email':
      return stringValue(value) && !compileRegex(EMAIL_RE, 'i').test(String(value))
        ? fail(rule)
        : null;
    case 'url':
      return stringValue(value) && !compileRegex(URL_RE, 'i').test(String(value))
        ? fail(rule)
        : null;
    case 'phone':
      return stringValue(value) && !compileRegex(PHONE_RE).test(String(value)) ? fail(rule) : null;
    case 'integer':
      return numericValue(value) !== null && !Number.isInteger(numericValue(value))
        ? fail(rule)
        : null;
    case 'number':
      return numericValue(value) === null && stringValue(value) ? fail(rule) : null;
    // Compared by calendar day, so the bound day itself passes for date and
    // dateTime values alike and the result does not depend on the time zone.
    case 'dateMin': {
      const day = dayOf(value);
      const limit = dayOf(rule.value);
      return day && limit && day < limit ? fail(rule, formatDay(limit, locale)) : null;
    }
    case 'dateMax': {
      const day = dayOf(value);
      const limit = dayOf(rule.value);
      return day && limit && day > limit ? fail(rule, formatDay(limit, locale)) : null;
    }
    case 'minFiles': {
      const files = fileList(value);
      const min = num(rule.value, 0);
      return files !== null && files.length < min ? fail(rule, `${min}`) : null;
    }
    case 'maxFiles': {
      const files = fileList(value);
      const max = num(rule.value, Infinity);
      return files !== null && files.length > max ? fail(rule, `${max}`) : null;
    }
    case 'fileSizeMaxMb': {
      const files = fileList(value);
      const limitMb = num(rule.value, Infinity);
      if (!files) return null;
      const oversize = files.some((f) => 'size' in f && f.size > limitMb * 1024 * 1024);
      return oversize ? fail(rule, `${limitMb}`) : null;
    }
    case 'fileType': {
      const files = fileList(value);
      if (!files) return null;
      const accepted = acceptedFileTypes(rule.accept);
      if (accepted.length === 0) return null;
      const wrong = files.some((f) => 'name' in f && !accepted.some((a) => acceptsFile(a, f)));
      return wrong ? fail(rule, accepted.join(', ')) : null;
    }
    case 'custom': {
      if (!rule.expression) return null;
      const { expression } = rule;
      const { data: result, error } = catchFn(() =>
        evalExpression(expression, allValues, timeZone),
      );
      // Such as an unknown function or too long a text: the answer is not known to be valid.
      if (error) return fail(rule);
      // A string from `msg()` is the author's message.
      if (typeof result === 'string') return result === '' ? null : { detail: '', message: result };
      return result === true || result === null ? null : fail(rule, '');
    }
    default:
      return null;
  }
}

/** The types of a "File type" rule (`pdf, .docx, image/png`), trimmed and in lower case. */
export function acceptedFileTypes(accept: string | undefined): string[] {
  return (accept ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Whether a file matches one accepted type: its MIME type exactly, a wildcard such as
 * `image/*` by prefix, or its name's ending, as the file dialog's `accept` does.
 */
function acceptsFile(accepted: string, file: { name: string; mimeType: string }): boolean {
  const mime = file.mimeType.toLowerCase();
  if (accepted.endsWith('/*') && mime.startsWith(accepted.slice(0, -1))) return true;
  return accepted === mime || file.name.toLowerCase().endsWith(accepted);
}

/**
 * Whether the question takes a single file: its "Max files" rule is 1. The file dialog then
 * picks one file, and a new pick replaces the file instead of adding to it.
 */
export function takesOneFile(el: FileElement): boolean {
  return num(el.validations.find((v) => v.rule === 'maxFiles')?.value, Infinity) === 1;
}

/** A failure of `rule`; the author's message, if set, may show `{detail}` too. */
function fail(rule: ValidationRule, detail = ''): RuleFailure {
  const message = rule.message ? rule.message.replaceAll('{detail}', detail) : undefined;
  return { detail, message };
}

function isEmpty(value: FieldValue): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

function lengthOf(value: FieldValue): number | null {
  if (typeof value === 'string') return value.length;
  if (Array.isArray(value)) return value.length;
  return null;
}

/** A finite number, or numeric text as one; null otherwise. */
export function numericValue(value: FieldValue): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function stringValue(value: FieldValue): boolean {
  return value !== null && value !== undefined && String(value) !== '';
}

/** The `YYYY-MM-DD` day of a date or `datetime-local` string, or null if it has none. */
function dayOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const day = /^\d{4}-\d{2}-\d{2}/.exec(value.trim())?.[0];
  return day && !Number.isNaN(Date.parse(day)) ? day : null;
}

/**
 * Seconds since midnight of a complete ISO time or date-time (`HH:mm[:ss]`,
 * `yyyy-MM-ddTHH:mm[:ss]`, with or without a fraction or zone), or null for anything else,
 * such as `09:99` or trailing text. A zone is not applied: this is the clock time as written.
 */
export function secondsOfDay(value: string): number | null {
  const v = value.trim();
  const isDateTime = zonedIsoDateTime.safeParse(v).success || localIsoDateTime.safeParse(v).success;
  if (!isDateTime && !anyIsoTime.safeParse(v).success) return null;
  // Validated above, so the parts sit at fixed positions: `HH:mm[:ss...]`.
  const time = isDateTime ? v.slice(11) : v;
  const seconds = time[5] === ':' ? Number(time.slice(6, 8)) : 0;
  return Number(time.slice(0, 2)) * 3600 + Number(time.slice(3, 5)) * 60 + seconds;
}

/**
 * Seconds of a time or date-time from the native picker's step base: midnight for a time,
 * `1970-01-01T00:00` for a date-time (`datetime-local` steps from the epoch, not from each
 * day's midnight, so e.g. 7-hour steps fall on other hours every day). Only the written
 * wall-clock counts, a zone offset is ignored. Null for other text.
 */
export function stepSeconds(value: string): number | null {
  const seconds = secondsOfDay(value);
  const v = value.trim();
  if (seconds === null || v[10] !== 'T') return seconds;
  return Date.parse(`${v.slice(0, 10)}T00:00Z`) / 1000 + seconds;
}

/**
 * A `YYYY-MM-DD` day in `locale`'s date format. Parsed and shown in UTC, so a day
 * whose local midnight does not exist (time-zone jumps) is not shifted. Falls back
 * to ISO for an invalid locale, so a message never fails to build.
 */
function formatDay(day: string, locale: string | undefined): string {
  if (!locale) return day;
  try {
    return new Date(day).toLocaleDateString(locale, { timeZone: 'UTC' });
  } catch {
    return day;
  }
}

function fileList(value: FieldValue): Extract<FieldValue, object[]> | null {
  if (Array.isArray(value) && value.length === 0) return [];
  if (Array.isArray(value) && typeof value[0] === 'object' && 'name' in value[0]) {
    return value as Extract<FieldValue, object[]>;
  }
  return null;
}

/**
 * Whether `value` is `base` plus a whole number of `step`s, as a number input's `step`
 * counts from its `min`. Without a positive step every value fits. The value is compared with
 * the nearest grid value, allowing a few ulps of the larger operand for float errors such as
 * 0.1 + 0.2 or large magnitudes, but never a quarter step, so off-step values still fail.
 */
function onStep(value: number, base: number, step: number | undefined): boolean {
  if (step === undefined || !(step > 0)) return true;
  const nearest = base + Math.round((value - base) / step) * step;
  const scale = Math.max(Math.abs(value), Math.abs(base), Math.abs(nearest));
  const tolerance = Math.min(8 * Number.EPSILON * scale, step / 4);
  return Math.abs(value - nearest) < tolerance || value === nearest;
}

function num(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

// Compiled through `compileRegex` so the server runs them on RE2 as well.
const EMAIL_RE = String.raw`^[^\s@]+@[^\s@]+\.[^\s@]+$`;
const URL_RE = String.raw`^(https?://)?([\w-]+\.)+[\w-]{2,}(/\S*)?$`;
const PHONE_RE = String.raw`^[+()\-\s\d]{7,20}$`;
