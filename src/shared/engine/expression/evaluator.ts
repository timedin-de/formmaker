import type { FieldValue } from '@shared/model/values.model';
import { compileRegex } from '../regex';
import { timeOfWallClock, wallClock } from '../wall-clock';
import type { Expr, ExprValue, Primitive } from './ast';
import { collectReferences, parse } from './parser';

export type EvalContext = Readonly<Record<string, FieldValue>>;

/** What functions know besides their arguments, as `this`. */
interface FunctionScope {
  /** IANA zone of local dates and times, by default that of this process. */
  timeZone?: string;
}

type ExprFunction = (this: FunctionScope, ...args: ExprValue[]) => ExprValue | string[] | number[];

type FunctionLibrary = Record<string, ExprFunction>;

/**
 * The most characters a default or `replace` may compute: a default with a longer result leaves
 * the question empty, a custom validation rule whose `replace` exceeds it fails.
 */
export const MAX_COMPUTED_TEXT = 100_000;

export const DEFAULT_FUNCTIONS: FunctionLibrary = {
  // -- aggregation / arithmetic -------------------------------------------------
  sum: (...ns) => sumNum(numbers(flatten(ns))),
  avg: (...ns) => {
    const flat = numbers(flatten(ns));
    return flat.length ? flat.reduce((a, b) => a + b, 0) / flat.length : null;
  },
  min: (...ns) => {
    const flat = numbers(flatten(ns));
    return flat.length ? Math.min(...flat) : null;
  },
  max: (...ns) => {
    const flat = numbers(flatten(ns));
    return flat.length ? Math.max(...flat) : null;
  },
  count: (...ns) => flatten(ns).filter((v) => v !== null && v !== undefined).length,
  round: (x, digits) => {
    const n = toNumber(x);
    const d = digits === undefined ? 0 : (toNumber(digits) ?? 0);
    return n === null ? null : Math.round(n * 10 ** d) / 10 ** d;
  },
  floor: (x) => {
    const n = toNumber(x);
    return n === null ? null : Math.floor(n);
  },
  ceil: (x) => {
    const n = toNumber(x);
    return n === null ? null : Math.ceil(n);
  },
  abs: (x) => {
    const n = toNumber(x);
    return n === null ? null : Math.abs(n);
  },

  // -- string helpers ------------------------------------------------------------
  concat: (...parts) =>
    flatten(parts)
      .map((p) => (p == null ? '' : String(p)))
      .join(''),
  length: (x) => {
    const s = x === null || x === undefined ? null : String(x);
    return s === null ? null : s.length;
  },
  lower: (x) => (x == null ? null : String(x).toLowerCase()),
  upper: (x) => (x == null ? null : String(x).toUpperCase()),
  trim: (x) => (x == null ? null : String(x).trim()),
  replace: (x, from, to) => {
    if (x == null || from == null) return x == null ? null : String(x);
    const text = String(x);
    const parts = text.split(String(from));
    const by = to == null ? '' : String(to);
    // The only function whose result can grow with the product of its arguments: check first.
    const length = text.length + (parts.length - 1) * (by.length - String(from).length);
    if (length > text.length && length > MAX_COMPUTED_TEXT) throw new Error('Text too long');
    return parts.join(by);
  },
  toText: (x) => (x == null ? '' : String(x)),

  // -- predicates ----------------------------------------------------------------
  contains: (x, needle) =>
    x != null && needle != null && String(x).toLowerCase().includes(String(needle).toLowerCase()),
  startsWith: (x, needle) => x != null && String(x).startsWith(String(needle)),
  endsWith: (x, needle) => x != null && String(x).endsWith(String(needle)),
  matches: (x, re) => {
    try {
      return x != null && compileRegex(String(re), 'i').test(String(x));
    } catch {
      return false;
    }
  },
  isEmpty: (x) => isEmptyValue(x),
  isNotEmpty: (x) => !isEmptyValue(x),

  // -- conditional / value -------------------------------------------------------
  if: (cond, a, b) => (truthy(cond) ? a : b),
  coalesce: (...ns) => flatten(ns).find((v) => v !== null && v !== undefined) ?? null,

  // -- dates ---------------------------------------------------------------------
  now: () => new Date().toISOString(),
  /** Completed units (see `CALENDAR_UNITS` and `ELAPSED_UNITS`) from `a` to `b`, negative when `b` is earlier. */
  dateDiff(a, b, unit = 'days') {
    // The singular works as well: `year` is `years`.
    const name = String(unit).replace(/s?$/, 's');
    const isElapsed = Object.hasOwn(ELAPSED_UNITS, name);
    if (!isElapsed && !Object.hasOwn(CALENDAR_UNITS, name))
      throw new Error(`Unknown date unit '${unit}'`);
    const parseAs = isElapsed ? parseTime : parseWallClock;
    const from = parseAs(a, this.timeZone);
    const to = parseAs(b, this.timeZone);
    if (from === null || to === null) return null;
    const diff = isElapsed
      ? (to - from) / ELAPSED_UNITS[name]
      : CALENDAR_UNITS[name](new Date(from), new Date(to));
    // `|| 0` turns -0 into 0.
    return Math.trunc(diff) || 0;
  },

  // -- validation-oriented (used by validators) -----------------------------------
  /** fail-helper: returns the string message — a custom validator flags non-empty strings as failures. */
  msg: (...parts) => parts.map((p) => (p == null ? '' : String(p))).join(' '),
  required: (x) => !isEmptyValue(x),
};

function flatten(values: ExprValue[]): ExprValue[] {
  const out: ExprValue[] = [];
  for (const v of values) {
    if (Array.isArray(v))
      out.push(
        ...v.map((item) =>
          typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean'
            ? item
            : String(item),
        ),
      );
    else out.push(v);
  }
  return out;
}

function numbers(values: ExprValue[]): number[] {
  const out: number[] = [];
  for (const v of values) {
    const n = toNumber(v);
    if (n !== null) out.push(n);
  }
  return out;
}

function sumNum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0);
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return null;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** A date, by itself or with a time but no zone. */
const LOCAL_DATE = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?))?$/;

/** A date with a time and a zone, as `now()` gives it. */
const ZONED_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * The clock time of a local date as if it were UTC, so its day stays as written even where a
 * clock change skips it. A date without a time is its midnight. Null for anything else.
 */
function localWallClock(value: ExprValue): number | null {
  const match = typeof value === 'string' && LOCAL_DATE.exec(value.trim());
  return match ? validTime(Date.parse(`${match[1]}T${match[2] ?? '00:00'}Z`)) : null;
}

/** The clock time of a date in `timeZone` as if it were UTC, for calendar units. */
function parseWallClock(value: ExprValue, timeZone?: string): number | null {
  const local = localWallClock(value);
  if (local !== null) return local;
  const time = parseTime(value, timeZone);
  return time === null ? null : validTime(Date.parse(`${wallClock(time, timeZone)}Z`));
}

/**
 * The point in time of a date, a local one taken in `timeZone`, for elapsed units. Other text
 * than ISO dates is null: `Date` would read it in the zone of this process.
 */
function parseTime(value: ExprValue, timeZone?: string): number | null {
  if (typeof value === 'number') return validTime(new Date(value).getTime());
  const local = localWallClock(value);
  if (local !== null) return validTime(timeOfWallClock(local, timeZone));
  const zoned = typeof value === 'string' && ZONED_DATE.exec(value.trim());
  return zoned ? validTime(Date.parse(zoned[0])) : null;
}

function validTime(time: number): number | null {
  return Number.isNaN(time) ? null : time;
}

/** The units of `dateDiff` that are elapsed time, in milliseconds. */
const ELAPSED_UNITS: Record<string, number> = { hours: 3_600_000, minutes: 60_000 };

/**
 * The units of `dateDiff` that compare local calendar days, whatever the time of day, with
 * fractions where a unit is not complete. They take clock times as if they were UTC.
 */
const CALENDAR_UNITS: Record<string, (from: Date, to: Date) => number> = {
  years: (from, to) => monthsBetween(from, to) / 12,
  months: monthsBetween,
  weeks: (from, to) => daysBetween(from, to) / 7,
  days: daysBetween,
};

/** Completed months: one is complete once its day of the month is reached again. */
function monthsBetween(from: Date, to: Date): number {
  if (to < from) return -monthsBetween(to, from);
  const months =
    (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + (to.getUTCMonth() - from.getUTCMonth());
  return to.getUTCDate() < from.getUTCDate() ? months - 1 : months;
}

function daysBetween(from: Date, to: Date): number {
  const day = (date: Date) => Math.floor(date.getTime() / 86_400_000);
  return day(to) - day(from);
}

/** Maps a FieldValue (which may hold objects) onto engine-safe primitives/arrays. */
function toExprValue(value: FieldValue): ExprValue {
  if (value === null) return null;
  const simple =
    typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
  if (simple) return value as Primitive;
  if (Array.isArray(value)) {
    return value.map((item) => {
      if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean')
        return item;
      if ('name' in item) return item.name;
      return '';
    }) as Primitive[];
  }
  if ('dataUrl' in value) return null;
  return null;
}

export function isEmptyValue(value: ExprValue | undefined): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return true;
  return false;
}

export function truthy(value: ExprValue): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

const EPS = 1e-10;

class ExpressionEvaluator {
  constructor(
    private readonly context: EvalContext,
    private readonly scope: FunctionScope,
    private readonly functions: FunctionLibrary,
  ) {}

  evaluate(expr: Expr): ExprValue {
    switch (expr.type) {
      case 'literal':
        return expr.value;
      case 'identifier':
        return this.resolve(expr.name);
      case 'unary':
        return this.evaluateUnary(expr);
      case 'binary':
        return this.evaluateBinary(expr);
      case 'call':
        return this.evaluateCall(expr);
    }
  }

  private resolve(name: string): ExprValue {
    return toExprValue(Object.hasOwn(this.context, name) ? (this.context[name] ?? null) : null);
  }

  private evaluateUnary(expr: Extract<Expr, { type: 'unary' }>): ExprValue {
    const operand = this.evaluate(expr.operand);
    if (expr.op === '!') return !truthy(operand);
    const n = toNumber(operand);
    return n === null ? null : -n;
  }

  private evaluateCall(expr: Extract<Expr, { type: 'call' }>): ExprValue {
    const { name } = expr;
    const fn = Object.hasOwn(this.functions, name) ? this.functions[name] : undefined;
    if (!fn) throw new Error(`Unknown function '${name}'`);
    const args = expr.args.map((a) => this.evaluate(a));
    return fn.apply(this.scope, args) as ExprValue;
  }

  private evaluateBinary(expr: Extract<Expr, { type: 'binary' }>): ExprValue {
    const { op } = expr;

    if (op === '&&') {
      const left = this.evaluate(expr.left);
      if (!truthy(left)) return false;
      return truthy(this.evaluate(expr.right));
    }
    if (op === '||') {
      const left = this.evaluate(expr.left);
      if (truthy(left)) return true;
      return truthy(this.evaluate(expr.right));
    }

    const left = this.evaluate(expr.left);
    const right = this.evaluate(expr.right);

    switch (op) {
      case '+': {
        const a = left;
        const b = right;
        if (typeof a === 'string' || typeof b === 'string') {
          return String(a ?? '') + String(b ?? '');
        }
        return numBin(a, b, (x, y) => x + y);
      }
      case '-':
        return numBin(left, right, (x, y) => x - y);
      case '*':
        return numBin(left, right, (x, y) => x * y);
      case '/':
        return numBin(left, right, (x, y) => (y === 0 ? Number.NaN : x / y));
      case '%':
        return numBin(left, right, (x, y) => (y === 0 ? Number.NaN : x % y));
      case '^':
        return numBin(left, right, (x, y) => Math.pow(x, y));
      case '==':
        return looseEquals(left, right);
      case '!=':
        return !looseEquals(left, right);
      case '~=':
        return looseEquals(collapse(nullify(left)), collapse(nullify(right)));
      case '<':
      case '<=':
      case '>':
      case '>=':
        return compare(left, right, op);
    }
  }
}

function collapse(value: ExprValue): ExprValue {
  if (typeof value === 'string') return value.trim().toLowerCase();
  return value;
}

function nullify(value: ExprValue): ExprValue {
  return value === null ? '' : value;
}

/** Numeric binary op with null propagation (null + anything = null). */
function numBin(a: ExprValue, b: ExprValue, op: (x: number, y: number) => number): number | null {
  const x = toNumber(a);
  const y = toNumber(b);
  if (x === null || y === null) return null;
  const result = op(x, y);
  if (!Number.isFinite(result)) return null;
  return Math.round(result / EPS) * EPS;
}

function looseEquals(a: ExprValue, b: ExprValue): boolean {
  if (a === null || b === null) return a === null && b === null;
  const na = toNumber(a);
  const nb = toNumber(b);
  if (na !== null && nb !== null) return na === nb;
  return String(a) === String(b);
}

function compare(a: ExprValue, b: ExprValue, op: '<' | '<=' | '>' | '>='): boolean {
  if (a === null || b === null) return false;
  const na = toNumber(a);
  const nb = toNumber(b);
  let relation: number;
  if (na !== null && nb !== null) {
    relation = na - nb;
  } else {
    relation = String(a).localeCompare(String(b));
  }
  switch (op) {
    case '<':
      return relation < 0;
    case '<=':
      return relation <= 0;
    case '>':
      return relation > 0;
    case '>=':
      return relation >= 0;
  }
}

const parsed = new Map<string, Expr>();
const PARSE_CACHE_LIMIT = 500;

/** Parse (and cache) an expression; the same sources are evaluated on every change. */
function parseCached(src: string): Expr {
  let expr = parsed.get(src);
  if (!expr) {
    expr = parse(src);
    if (parsed.size >= PARSE_CACHE_LIMIT) parsed.clear();
    parsed.set(src, expr);
  }
  return expr;
}

/**
 * Parse + evaluate an expression against a values context.
 * Throws on syntax errors; resolves unknown identifiers to null.
 * Local dates are those of the IANA `timeZone`, by default the zone of this process.
 */
export function evalExpression(
  src: string,
  context: EvalContext,
  timeZone?: string,
  functions: FunctionLibrary = DEFAULT_FUNCTIONS,
): ExprValue {
  return new ExpressionEvaluator(context, { timeZone }, functions).evaluate(parseCached(src));
}

/** List the field ids referenced by an expression string. */
export function expressionReferences(src: string): string[] {
  try {
    return [...collectReferences(parseCached(src))];
  } catch {
    return [];
  }
}
