import { dict } from '@shared/helper';
import { elementId } from '@shared/model';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_FUNCTIONS, evalExpression, type EvalContext } from './expression/evaluator';
import { ExpressionSyntaxError, renameReferences } from './expression/lexer';
import { parse } from './expression/parser';
import { collectReferences } from './expression/parser';

describe('ExpressionParser', () => {
  it('parses number literals', () => {
    const e = parse('42');
    expect(e).toEqual({ type: 'literal', value: 42 });
  });

  it('parses string literals', () => {
    const e = parse("'hello world'");
    expect(e).toEqual({ type: 'literal', value: 'hello world' });
  });

  it('parses boolean literals', () => {
    expect(parse('true')).toEqual({ type: 'literal', value: true });
    expect(parse('false')).toEqual({ type: 'literal', value: false });
    expect(parse('null')).toEqual({ type: 'literal', value: null });
  });

  it('parses identifiers', () => {
    const e = parse('field_a');
    expect(e).toEqual({ type: 'identifier', name: 'field_a' });
  });

  it('parses binary arithmetic', () => {
    const e = parse('1 + 2 * 3');
    expect(e).toEqual({
      type: 'binary',
      op: '+',
      left: { type: 'literal', value: 1 },
      right: {
        type: 'binary',
        op: '*',
        left: { type: 'literal', value: 2 },
        right: { type: 'literal', value: 3 },
      },
    });
  });

  it('parses parenthesized expression', () => {
    const e = parse('(1 + 2) * 3');
    expect(e).toEqual({
      type: 'binary',
      op: '*',
      left: {
        type: 'binary',
        op: '+',
        left: { type: 'literal', value: 1 },
        right: { type: 'literal', value: 2 },
      },
      right: { type: 'literal', value: 3 },
    });
  });

  it('parses function call', () => {
    const e = parse('sum(a, b)');
    expect(e).toEqual({
      type: 'call',
      name: 'sum',
      args: [
        { type: 'identifier', name: 'a' },
        { type: 'identifier', name: 'b' },
      ],
    });
  });

  it('parses unary negation', () => {
    const e = parse('-x');
    expect(e).toEqual({ type: 'unary', op: '-', operand: { type: 'identifier', name: 'x' } });
  });

  it('reads a minus between names as a subtraction', () => {
    expect(parse('price-tax')).toEqual({
      type: 'binary',
      op: '-',
      left: { type: 'identifier', name: 'price' },
      right: { type: 'identifier', name: 'tax' },
    });
  });

  it('keeps the dot out of names', () => {
    expect(() => parse('address.street')).toThrow(/Unexpected character '\.'/);
  });

  it('collects references', () => {
    const refs = collectReferences(parse('(a + b) * c'));
    expect([...refs].sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('ExpressionEvaluator', () => {
  it('evaluates arithmetic', () => {
    expect(evalExpression('2 + 3 * 4', {})).toBe(14);
    expect(evalExpression('(2 + 3) * 4', {})).toBe(20);
    expect(evalExpression('10 / 3', {})).toBeCloseTo(3.333, 2);
    expect(evalExpression('10 % 3', {})).toBe(1);
    expect(evalExpression('2 ^ 3', {})).toBe(8);
  });

  it('subtracts generated ids written without spaces', () => {
    const [a, b] = [elementId('q'), elementId('q')];
    const context = dict<number>();
    context[a] = 5;
    context[b] = 2;
    expect(evalExpression(`${a}-${b}`, context)).toBe(3);
  });

  it('ignores inherited object properties', () => {
    expect(() => evalExpression('constructor(1)', {})).toThrow(/Unknown function/);
    expect(() => evalExpression('__proto__(1)', {})).toThrow(/Unknown function/);
    expect(evalExpression('constructor', {})).toBeNull();
  });

  it('evaluates unary', () => {
    expect(evalExpression('-5', {})).toBe(-5);
    expect(evalExpression('!true', {})).toBe(false);
  });

  it('evaluates comparisons', () => {
    expect(evalExpression('1 < 2', {})).toBe(true);
    expect(evalExpression('2 >= 2', {})).toBe(true);
    expect(evalExpression('3 == 3', {})).toBe(true);
    expect(evalExpression('3 != 3', {})).toBe(false);
    expect(evalExpression('3 ~= 3', {})).toBe(true);
    expect(evalExpression("'abc' ~= 'ABC'", {})).toBe(true);
  });

  it('evaluates logical', () => {
    expect(evalExpression('true && false', {})).toBe(false);
    expect(evalExpression('true || false', {})).toBe(true);
    expect(evalExpression('!false', {})).toBe(true);
  });

  it('evaluates string concatenation with +', () => {
    expect(evalExpression("'hello' + ' ' + 'world'", {})).toBe('hello world');
    expect(evalExpression("'count: ' + 5", {})).toBe('count: 5');
  });

  it('evaluates identifiers against context', () => {
    const ctx: EvalContext = { a: 10, b: 20 };
    expect(evalExpression('a + b', ctx)).toBe(30);
  });

  it('treats unknown identifiers as null', () => {
    expect(evalExpression('a + b', { a: 5 })).toBeNull();
  });

  it('evaluates functions', () => {
    const ctx: EvalContext = { a: 3, b: 7 };
    expect(evalExpression('sum(a, b)', ctx)).toBe(10);
    expect(evalExpression('max(a, b)', ctx)).toBe(7);
    expect(evalExpression('min(a, b)', ctx)).toBe(3);
    expect(evalExpression('count(a, b, null)', ctx)).toBe(2);
    expect(evalExpression('if(b > 5, "big", "small")', ctx)).toBe('big');
    expect(evalExpression('concat("Hello, ", b)', ctx)).toBe('Hello, 7');
    expect(evalExpression('lower("ABC")', {})).toBe('abc');
    expect(evalExpression('upper("abc")', {})).toBe('ABC');
    expect(evalExpression('length("test")', {})).toBe(4);
    expect(evalExpression('abs(-5)', {})).toBe(5);
    expect(evalExpression('round(3.456, 2)', {})).toBeCloseTo(3.46, 4);
    expect(evalExpression('round(3.456)', {})).toBe(3);
    expect(evalExpression('floor(3.7)', {})).toBe(3);
    expect(evalExpression('ceil(3.2)', {})).toBe(4);
  });

  describe('calls every function by its documented name', () => {
    /** Arguments and expected result per function. */
    const calls: Record<string, [args: string, expected: unknown]> = {
      sum: ['1, 2', 3],
      avg: ['1, 3', 2],
      min: ['1, 2', 1],
      max: ['1, 2', 2],
      count: ['1, null', 1],
      round: ['1.26, 1', 1.3],
      floor: ['1.7', 1],
      ceil: ['1.2', 2],
      abs: ['-1', 1],
      concat: ['"a", 1', 'a1'],
      length: ['"abc"', 3],
      lower: ['"Ab"', 'ab'],
      upper: ['"Ab"', 'AB'],
      trim: ['" a "', 'a'],
      replace: ['"a-b", "-", "+"', 'a+b'],
      toText: ['5', '5'],
      contains: ['"Hello", "ELL"', true],
      startsWith: ['"Hello", "He"', true],
      endsWith: ['"Hello", "lo"', true],
      matches: ['"abc", "^a"', true],
      isEmpty: ['""', true],
      isNotEmpty: ['""', false],
      if: ['true, 1, 2', 1],
      coalesce: ['null, 2', 2],
      now: ['', expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/)],
      dateDiff: ['"2026-01-01", "2026-01-31"', 30],
      msg: ['"a", "b"', 'a b'],
      required: ['"a"', true],
    };

    it.each(Object.keys(DEFAULT_FUNCTIONS))('%s', (name) => {
      const [args, expected] = calls[name];
      expect(evalExpression(`${name}(${args})`, {})).toEqual(expected);
    });
  });

  it.each([
    ['2020-01-20', '2021-01-01', 0],
    ['2020-01-20', '2021-01-19', 0],
    ['2020-01-20', '2021-01-20', 1],
    ['2020-12-31', '2021-01-01', 0],
    ['2020-02-29', '2021-02-28', 0],
    ['2020-02-29', '2021-03-01', 1],
    ['2021-01-01', '2020-01-20', 0],
    ['2021-01-20', '2020-01-20', -1],
    ['2020-01-20', '2021-01-20T00:00', 1],
    ['2020-01-20', '2021-01-19T23:59', 0],
  ])('counts completed years from %s to %s', (from, to, years) => {
    expect(evalExpression('dateDiff(a, b, "years")', { a: from, b: to })).toBe(years);
  });

  it.each([
    ['months', '2026-01-15', '2026-03-14', 1],
    ['months', '2026-01-15', '2026-03-15', 2],
    ['months', '2025-11-15', '2026-02-15', 3],
    ['months', '2026-01-31', '2026-02-28', 0],
    ['months', '2026-01-31', '2026-03-01', 1],
    ['months', '2026-03-15', '2026-01-15', -2],
    ['weeks', '2026-12-01', '2026-12-14', 1],
    ['weeks', '2026-12-01', '2026-12-15', 2],
    ['weeks', '2026-12-15', '2026-12-02', -1],
    ['days', '2026-12-01', '2026-12-15', 14],
    ['hours', '2026-12-22T08:30', '2026-12-22T10:29', 1],
    ['hours', '2026-12-22', '2026-12-22T10:00', 10],
    ['hours', '2026-12-22T10:00', '2026-12-22T08:30', -1],
    ['minutes', '2026-12-22T23:30', '2026-12-23T00:15', 45],
    ['minutes', '2026-12-22T10:00:00', '2026-12-22T10:01:59', 1],
  ])('counts completed %s from %s to %s', (unit, from, to, expected) => {
    expect(evalExpression('dateDiff(a, b, unit)', { a: from, b: to, unit })).toBe(expected);
  });

  it.each([
    ['year', 2],
    ['month', 24],
    ['week', 104],
    ['day', 730],
    ['hour', 17520],
    ['minute', 1051200],
  ])('takes the singular %s as a date unit', (unit, expected) => {
    // In winter on both ends, so no clock change adds or removes an hour.
    const ctx = { a: '2025-01-01', b: '2027-01-01', unit };
    expect(evalExpression('dateDiff(a, b, unit)', ctx)).toBe(expected);
  });

  it.each(['"yeers"', '"yearss"', '""', '"toString"', 'null'])(
    'rejects %s as a date unit',
    (unit) => {
      expect(() => evalExpression(`dateDiff("2026-01-01", null, ${unit})`, {})).toThrow(
        'Unknown date unit',
      );
    },
  );

  it.each([
    ['2026-12-22', '2026-12-22T00:00', 0],
    ['2026-12-22', '2026-12-22T23:59', 0],
    ['2026-12-22T23:59', '2026-12-23T00:00', 1],
    ['2026-12-23', '2026-12-22T23:59', -1],
    ['2026-02-28', '2026-03-01', 1],
    // Across the clock changes in Europe and the US.
    ['2026-03-01T00:00', '2026-04-01T00:00', 31],
    ['2026-10-01T00:00', '2026-12-01T00:00', 61],
  ])('counts calendar days from %s to %s', (from, to, days) => {
    expect(evalExpression('dateDiff(a, b)', { a: from, b: to })).toBe(days);
  });

  it.each([
    // 23:30 and 00:30 in UTC, the same day in Tokyo.
    ['days', '2026-12-20T23:30:00Z', '2026-12-21T00:30:00Z', 'UTC', 1],
    ['days', '2026-12-20T23:30:00Z', '2026-12-21T00:30:00Z', 'Asia/Tokyo', 0],
    ['days', '2026-12-21', '2026-12-20T23:30:00Z', 'Asia/Tokyo', 0],
    ['years', '2008-12-21', '2026-12-20T23:30:00Z', 'UTC', 17],
    ['years', '2008-12-21', '2026-12-20T23:30:00Z', 'Asia/Tokyo', 18],
    // Samoa skipped 2011-12-30: it stays the day before the 31st.
    ['days', '2011-12-30', '2011-12-31', 'Pacific/Apia', 1],
    ['months', '2011-11-30', '2011-12-30', 'Pacific/Apia', 1],
    ['hours', '2011-12-29', '2011-12-31', 'Pacific/Apia', 24],
    // Local times are elapsed time in the zone.
    ['hours', '2026-12-21T08:00', '2026-12-21T00:00:00Z', 'Asia/Tokyo', 1],
    ['hours', '2026-03-29', '2026-03-30', 'Europe/Berlin', 23],
    ['hours', '2026-10-25', '2026-10-26', 'Europe/Berlin', 25],
    // A skipped 02:30 is 03:30, a repeated one the first.
    ['minutes', '2026-03-29T02:30', '2026-03-29T01:30:00Z', 'Europe/Berlin', 0],
    ['minutes', '2026-10-25T02:30', '2026-10-25T00:30:00Z', 'Europe/Berlin', 0],
  ])('counts %s from %s to %s in %s', (unit, from, to, timeZone, expected) => {
    const ctx = { a: from, b: to, unit };
    expect(evalExpression('dateDiff(a, b, unit)', ctx, timeZone)).toBe(expected);
    vi.stubEnv('TZ', timeZone);
    try {
      expect(evalExpression('dateDiff(a, b, unit)', ctx)).toBe(expected);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each(['12/20/2026', '12/20/2026 23:30', '2026-1-5', '2026', 'soon'])(
    'does not guess the date %s, which would depend on the zone of the process',
    (text) => {
      for (const unit of ['days', 'hours']) {
        const ctx = { a: text, unit };
        expect(evalExpression('dateDiff(a, "2026-12-20", unit)', ctx, 'Asia/Tokyo')).toBeNull();
      }
    },
  );

  it.each(['2026-12-20T23:30:00.000Z', '2026-12-20T23:30Z', '2026-12-21T01:30:00+02:00'])(
    'takes the zoned date-time %s',
    (text) => {
      const expression = 'dateDiff(a, "2026-12-20T23:31:00Z", "minutes")';
      expect(evalExpression(expression, { a: text })).toBe(1);
    },
  );

  it('has no difference between a date and an empty value', () => {
    expect(evalExpression('dateDiff(a, "2021-01-20")', { a: null })).toBeNull();
  });

  it('evaluates coalesce', () => {
    expect(evalExpression('coalesce(null, 2, 3)', {})).toBe(2);
    expect(evalExpression('coalesce(null, null)', {})).toBeNull();
  });

  it('returns null on division by zero', () => {
    expect(evalExpression('10 / 0', {})).toBeNull();
  });

  it('evaluates nested expression', () => {
    const ctx: EvalContext = { x: 2, y: 3 };
    expect(evalExpression('(x + y) * (x - 1)', ctx)).toBe(5);
  });
});

describe('renameReferences', () => {
  const names = { age: 'q_1', sum: 'q_2', limit: 'q_3' };

  it('renames field references and keeps spacing and everything else as written', () => {
    expect(renameReferences('age  >=18 and (limit* age)', names)).toBe('q_1  >=18 and (q_3* q_1)');
  });

  it('leaves strings, keywords, numbers and called functions alone', () => {
    expect(renameReferences('sum(age, \'age\') == true or "limit" != null', names)).toBe(
      'sum(q_1, \'age\') == true or "limit" != null',
    );
  });

  it('renames a field named like a function where it is not called', () => {
    expect(renameReferences('sum + sum(1)', names)).toBe('q_2 + sum(1)');
  });

  it('does not treat names that only start with a known name as references', () => {
    expect(renameReferences('ages + age_limit', names)).toBe('ages + age_limit');
  });

  it('throws for an expression it cannot tokenize', () => {
    expect(() => renameReferences("age == 'open", names)).toThrow(ExpressionSyntaxError);
  });
});
