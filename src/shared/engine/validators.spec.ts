import { createElement, type FileElement, type ValidationRule } from '@shared/model';
import type { QuestionDefinition } from '@shared/model/form.model';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_COMPUTED_TEXT } from './expression/evaluator';
import {
  acceptedFileTypes,
  secondsOfDay,
  stepSeconds,
  takesOneFile,
  TIME_STEP_RULE_ID,
  validateElementValue,
} from './validators';

describe('takesOneFile', () => {
  const newFile = (): FileElement => createElement('file', 'Upload') as FileElement;
  const file = (validations: ValidationRule[]): FileElement => ({ ...newFile(), validations });

  it('starts new file questions at one file', () => {
    expect(takesOneFile(newFile())).toBe(true);
  });

  it('follows the max files rule', () => {
    expect(takesOneFile(file([{ id: 'm', rule: 'maxFiles', value: 3 }]))).toBe(false);
    expect(takesOneFile(file([{ id: 'm', rule: 'maxFiles', value: 1 }]))).toBe(true);
    expect(takesOneFile(file([]))).toBe(false);
  });
});

describe('acceptedFileTypes', () => {
  it('trims, lowercases and drops empty entries', () => {
    expect(acceptedFileTypes(' PDF, .docx ,, image/png')).toEqual(['pdf', '.docx', 'image/png']);
    expect(acceptedFileTypes(undefined)).toEqual([]);
  });
});

const message = 'a';
const textEl = (overrides?: Partial<QuestionDefinition>): QuestionDefinition =>
  ({ id: 'q1', type: 'text', label: 'Name', ...overrides }) as QuestionDefinition;

describe('validateElementValue', () => {
  it('passes for empty optional field', () => {
    const r = validateElementValue(textEl(), '', {});
    expect(r.valid).toBe(true);
  });

  it('flags required empty', () => {
    const r = validateElementValue(textEl({ required: true }), '', {});
    expect(r.valid).toBe(false);
    expect(r.failures).toEqual([{ ruleId: '__required__', type: 'required', params: {} }]);
  });

  it('leaves the message to the UI unless the author wrote one', () => {
    const builtIn = textEl({ validations: [{ id: 'a', rule: 'minLength', value: 3 }] });
    expect(validateElementValue(builtIn, 'ab', {}).failures).toEqual([
      { ruleId: 'a', type: 'minLength', params: { detail: '3' }, message: undefined },
    ]);

    const own = textEl({
      validations: [{ id: 'a', rule: 'minLength', value: 3, message: 'At least {detail}!' }],
    });
    expect(validateElementValue(own, 'ab', {}).failures[0].message).toBe('At least 3!');
  });

  it('passes required non-empty', () => {
    expect(validateElementValue(textEl({ required: true }), 'Bob', {}).valid).toBe(true);
  });

  it('min/max length', () => {
    const el = textEl({ validations: [{ id: 'a', rule: 'minLength', value: 3, message }] });
    expect(validateElementValue(el, 'ab', {}).valid).toBe(false);
    expect(validateElementValue(el, 'abc', {}).valid).toBe(true);
  });

  it('email rule', () => {
    const el = textEl({ validations: [{ id: 'a', rule: 'email', message }] });
    expect(validateElementValue(el, 'not-an-email', {}).valid).toBe(false);
    expect(validateElementValue(el, 'a@b.co', {}).valid).toBe(true);
  });

  it('pattern rule', () => {
    const el = textEl({
      validations: [{ id: 'a', rule: 'pattern', pattern: '^[A-Z]{2}\\d{3}$', message: '' }],
    });
    expect(validateElementValue(el, 'AB123', {}).valid).toBe(true);
    expect(validateElementValue(el, 'ab123', {}).valid).toBe(false);
  });

  it('number min/max', () => {
    const el = textEl({
      type: 'number',
      validations: [
        { id: 'a', rule: 'min', value: 10, message },
        { id: 'b', rule: 'max', value: 20, message },
      ],
    });
    expect(validateElementValue(el, 5, {}).valid).toBe(false);
    expect(validateElementValue(el, 15, {}).valid).toBe(true);
    expect(validateElementValue(el, 25, {}).valid).toBe(false);
  });

  it('number step counts from 0', () => {
    const el = textEl({ type: 'number', step: 10 } as Partial<QuestionDefinition>);
    expect(validateElementValue(el, 20, {}).valid).toBe(true);
    expect(validateElementValue(el, -10, {}).valid).toBe(true);
    const { failures } = validateElementValue(el, 13, {});
    expect(failures).toEqual([
      { ruleId: '__step__', type: 'step', params: { detail: '10', base: '0' } },
    ]);
  });

  it('number step counts from the min rule', () => {
    const el = textEl({
      type: 'number',
      step: 10,
      validations: [{ id: 'a', rule: 'min', value: 3, message }],
    } as Partial<QuestionDefinition>);
    expect(validateElementValue(el, 13, {}).valid).toBe(true);
    expect(validateElementValue(el, 20, {}).valid).toBe(false);
  });

  it('number step tolerates float errors and ignores an empty answer', () => {
    const el = textEl({ type: 'number', step: 0.1 } as Partial<QuestionDefinition>);
    expect(validateElementValue(el, 0.1 + 0.2, {}).valid).toBe(true);
    expect(validateElementValue(el, 0.35, {}).valid).toBe(false);
    expect(validateElementValue(el, null, {}).valid).toBe(true);
  });

  it('number step flags off-step values after many steps', () => {
    const el = textEl({ type: 'number', step: 1 } as Partial<QuestionDefinition>);
    expect(validateElementValue(el, 1e9 + 0.5, {}).valid).toBe(false);
    expect(validateElementValue(el, 1e9, {}).valid).toBe(true);
  });

  it('number step accepts grid values with a non-zero base and at large magnitudes', () => {
    const el = textEl({
      type: 'number',
      step: 0.1,
      validations: [{ id: 'a', rule: 'min', value: 0.05, message }],
    } as Partial<QuestionDefinition>);
    expect(validateElementValue(el, 0.05 + 3 * 0.1, {}).valid).toBe(true);
    expect(validateElementValue(el, 0.05 + 1e14 * 0.1, {}).valid).toBe(true);
    expect(validateElementValue(el, 0.05 + 1e14 * 0.1 + 0.05, {}).valid).toBe(false);

    const unbased = textEl({ type: 'number', step: 0.1 } as Partial<QuestionDefinition>);
    expect(validateElementValue(unbased, 1e13 + 0.1, {}).valid).toBe(true);
    expect(validateElementValue(unbased, 1e13 + 0.15, {}).valid).toBe(false);
  });

  it('custom expression referencing another field', () => {
    const el = textEl({
      validations: [
        { id: 'a', rule: 'custom', expression: 'required(q1) && q1 == q_confirm', message },
      ],
    });
    const values = { q1: 'secret', q_confirm: 'secret' };
    expect(validateElementValue(el, 'secret', values).valid).toBe(true);
    expect(validateElementValue(el, 'secret', { ...values, q_confirm: 'nope' }).valid).toBe(false);
  });

  it('custom expression can return a message string', () => {
    const el = textEl({
      validations: [
        { id: 'a', rule: 'custom', expression: 'msg("Password too short")', value: 0, message },
      ],
    });
    const r = validateElementValue(el, 'x', {});
    expect(r.valid).toBe(false);
    expect(r.failures[0].message).toBe('Password too short');
  });

  it('file rules', () => {
    const el = textEl({
      type: 'file',
      validations: [
        { id: 'a', rule: 'minFiles', value: 2, message: '' },
        { id: 'b', rule: 'fileType', accept: '.pdf', message: '' },
      ],
    });
    const pdf = { size: 1, mimeType: 'application/pdf', dataUrl: 'data:;base64,AA==' };
    const onePdf = [{ ...pdf, name: 'a.pdf' }];
    const twoPdf = [...onePdf, { ...pdf, name: 'b.pdf' }];
    expect(validateElementValue(el, onePdf, {}).valid).toBe(false); // minFiles
    expect(validateElementValue(el, twoPdf, {}).valid).toBe(true);
  });

  const withRule = (rule: Partial<ValidationRule>, overrides = {}) =>
    textEl({ validations: [{ id: 'r', rule: 'custom', message, ...rule }], ...overrides });
  const ok = (el: QuestionDefinition, v: unknown) => validateElementValue(el, v as never, {}).valid;

  it('maxLength on strings and arrays', () => {
    const el = withRule({ rule: 'maxLength', value: 3 });
    expect(ok(el, 'abcd')).toBe(false);
    expect(ok(el, 'abc')).toBe(true);
    expect(ok(el, 5)).toBe(true); // no length -> skipped
  });

  it('between is inclusive and skips non-numeric values', () => {
    const el = withRule({ rule: 'between', value: 1, valueTo: 5 });
    expect(ok(el, 0)).toBe(false);
    expect(ok(el, 1)).toBe(true);
    expect(ok(el, 5)).toBe(true);
    expect(ok(el, '6')).toBe(false);
    expect(ok(el, 'abc')).toBe(true);
  });

  it('url and phone rules', () => {
    const url = withRule({ rule: 'url' });
    expect(ok(url, 'https://example.com/a')).toBe(true);
    expect(ok(url, 'example.com')).toBe(true);
    expect(ok(url, 'not a url')).toBe(false);
    expect(ok(url, '')).toBe(true);

    const phone = withRule({ rule: 'phone' });
    expect(ok(phone, '+49 (30) 123-4567')).toBe(true);
    expect(ok(phone, '12')).toBe(false);
    expect(ok(phone, 'call me maybe')).toBe(false);
  });

  it('integer and number rules', () => {
    const int = withRule({ rule: 'integer' });
    expect(ok(int, 3)).toBe(true);
    expect(ok(int, '3.5')).toBe(false);

    const num = withRule({ rule: 'number' });
    expect(ok(num, '12')).toBe(true);
    expect(ok(num, 'twelve')).toBe(false);
    expect(ok(num, '')).toBe(true);
  });

  it('dateMin and dateMax', () => {
    const min = withRule({ rule: 'dateMin', value: '2026-01-10', message: '{detail}' });
    expect(ok(min, '2026-01-09')).toBe(false);
    expect(ok(min, '2026-01-10')).toBe(true);
    expect(ok(min, 'garbage')).toBe(true);
    expect(validateElementValue(min, '2026-01-01', {}).failures[0].message).toContain('2026-01-10');
    expect(validateElementValue(min, '2026-01-01', {}, 'de-DE').failures[0].message).toBe(
      '10.1.2026',
    );
    expect(validateElementValue(min, '2026-01-01', {}, 'en-US').failures[0].message).toBe(
      '1/10/2026',
    );
    // An invalid locale (e.g. an untranslated key) falls back to ISO instead of throwing.
    expect(validateElementValue(min, '2026-01-01', {}, 'common.locale').failures[0].message).toBe(
      '2026-01-10',
    );

    const max = withRule({ rule: 'dateMax', value: '2026-01-10' });
    expect(ok(max, '2026-01-11')).toBe(false);
    expect(ok(max, '2026-01-10')).toBe(true);
  });

  describe('in a time zone that skipped a day', () => {
    afterEach(() => vi.unstubAllEnvs());

    it('shows the bound day itself', () => {
      // Samoa skipped 2011-12-30, so its local midnight does not exist.
      vi.stubEnv('TZ', 'Pacific/Apia');
      const max = withRule({ rule: 'dateMax', value: '2011-12-30', message: '{detail}' });
      expect(validateElementValue(max, '2012-01-01', {}, 'de-DE').failures[0].message).toBe(
        '30.12.2011',
      );
    });
  });

  it('dateMin and dateMax include the whole bound day for dateTime values', () => {
    const min = withRule({ rule: 'dateMin', value: '2026-01-10' }, { type: 'dateTime' });
    expect(ok(min, '2026-01-10T00:30')).toBe(true);
    expect(ok(min, '2026-01-09T23:59')).toBe(false);

    const max = withRule({ rule: 'dateMax', value: '2026-01-10' }, { type: 'dateTime' });
    expect(ok(max, '2026-01-10T23:30')).toBe(true);
    expect(ok(max, '2026-01-11T00:00')).toBe(false);
  });

  it('min/maxLength count selected options on multiChoice with an option message', () => {
    const options = ['a', 'b', 'c'].map((v) => ({ id: v, label: v, value: v }));
    const el = textEl({
      type: 'multiChoice',
      options,
      validations: [
        { id: 'min', rule: 'minLength', value: 2, message },
        { id: 'max', rule: 'maxLength', value: 2, message: 'message 2' },
      ],
    });
    expect(ok(el, ['a', 'b'])).toBe(true);
    expect(validateElementValue(el, ['a'], {}).failures[0].message).toBe(message);
    expect(validateElementValue(el, ['a', 'b', 'c'], {}).failures[0].message).toContain(
      'message 2',
    );
  });

  it('maxFiles, fileSizeMaxMb and fileType by mime type', () => {
    const file = (name: string, size: number, mimeType = 'text/plain') => ({
      name,
      size,
      mimeType,
    });
    expect(ok(withRule({ rule: 'maxFiles', value: 1 }), [file('a', 1), file('b', 1)])).toBe(false);
    expect(ok(withRule({ rule: 'maxFiles', value: 2 }), [file('a', 1), file('b', 1)])).toBe(true);

    const size = withRule({ rule: 'fileSizeMaxMb', value: 1 });
    expect(ok(size, [file('a', 2 * 1024 * 1024)])).toBe(false);
    expect(ok(size, [file('a', 1024)])).toBe(true);

    const type = withRule({ rule: 'fileType', accept: 'image/png, .PDF' });
    expect(ok(type, [file('a.txt', 1, 'image/png')])).toBe(true);
    expect(ok(type, [file('A.pdf', 1)])).toBe(true);
    expect(ok(type, [file('a.txt', 1)])).toBe(false);
    expect(ok(withRule({ rule: 'fileType', accept: '' }), [file('a.txt', 1)])).toBe(true);

    // Wildcards match by MIME prefix, as the file dialog's `accept` does.
    const images = withRule({ rule: 'fileType', accept: 'image/*' });
    expect(ok(images, [file('a', 1, 'image/jpeg')])).toBe(true);
    expect(ok(images, [file('a.png', 1, 'text/plain')])).toBe(false);
  });

  it('ignores invalid patterns and unknown rules', () => {
    expect(ok(withRule({ rule: 'pattern', pattern: '(' }), 'x')).toBe(true);
  });

  it('rejects choice options that are not configured', () => {
    const options = [
      { id: 'o1', label: 'A' },
      { id: 'o2', label: 'B' },
    ];
    const single = textEl({ type: 'choice', options });
    expect(ok(single, 'o1')).toBe(true);
    expect(ok(single, 'A')).toBe(false); // labels are not answers
    expect(ok(single, 'z')).toBe(false);
    expect(ok(single, ['o1'])).toBe(false); // wrong arity
    expect(ok(single, '')).toBe(true); // empty is the required rule's job

    const multi = textEl({ type: 'multiChoice', options });
    expect(ok(multi, ['o1', 'o2'])).toBe(true);
    expect(ok(multi, ['o1', 'z'])).toBe(false);
    expect(ok(multi, 'o1')).toBe(false);
  });

  it('reports only the required flag for an empty answer, not its rules', () => {
    const el = textEl({
      required: true,
      validations: [{ id: 'r', rule: 'minLength', value: 3, message }],
    });
    const { failures } = validateElementValue(el, '', {});
    expect(failures).toEqual([expect.objectContaining({ type: 'required' })]);
  });

  it('custom expression yields a default message for false results', () => {
    const el = withRule({ rule: 'custom', expression: 'false' });
    const r = validateElementValue(el, 'x', {});
    expect(r.valid).toBe(false);
    expect(r.failures[0].type).toBe('custom');
  });

  it('fails a custom expression that cannot be evaluated instead of throwing', () => {
    const unknown = withRule({ rule: 'custom', expression: 'unknown(q1)' });
    expect(validateElementValue(unknown, 'x', {}).failures[0].message).toBe(message);

    const replace = withRule({ rule: 'custom', expression: "replace(q1, 'x', 'xx') != ''" });
    const validate = (q1: string) => validateElementValue(replace, q1, { q1 }).valid;
    expect(validate('x')).toBe(true);
    expect(validate('x'.repeat(MAX_COMPUTED_TEXT))).toBe(false);
  });

  describe('time interval', () => {
    const timeEl = (type: 'time' | 'dateTime', value: number, multiplier: '1' | '60' | '3600') =>
      ({ id: 'q1', type, label: 'At', timeInterval: { value, multiplier } }) as QuestionDefinition;
    const ruleIds = (el: QuestionDefinition, v: string) =>
      validateElementValue(el, v, {}).failures.map((f) => f.ruleId);

    it('accepts times on the step', () => {
      expect(ruleIds(timeEl('time', 15, '60'), '10:45')).toEqual([]);
      expect(ruleIds(timeEl('time', 2, '3600'), '14:00')).toEqual([]);
      expect(ruleIds(timeEl('time', 30, '1'), '10:45:30')).toEqual([]);
    });

    it('flags times off the step instead of rounding them', () => {
      expect(ruleIds(timeEl('time', 15, '60'), '10:07')).toEqual([TIME_STEP_RULE_ID]);
      expect(ruleIds(timeEl('time', 1, '60'), '10:07:30')).toEqual([TIME_STEP_RULE_ID]);
      expect(ruleIds(timeEl('time', 2, '3600'), '13:00')).toEqual([TIME_STEP_RULE_ID]);
    });

    it('checks the time part of date times', () => {
      expect(ruleIds(timeEl('dateTime', 15, '60'), '2026-11-10T10:30')).toEqual([]);
      expect(ruleIds(timeEl('dateTime', 15, '60'), '2026-11-10T10:31')).toEqual([
        TIME_STEP_RULE_ID,
      ]);
    });

    it('counts date-time steps from the epoch, like the native datetime-local picker', () => {
      // 7 hours do not divide a day: the picker's steps move to other hours every day.
      const sevenHours = timeEl('dateTime', 7, '3600');
      expect(ruleIds(sevenHours, '1970-01-02T04:00')).toEqual([]);
      expect(ruleIds(sevenHours, '1969-12-31T17:00')).toEqual([]);
      expect(ruleIds(sevenHours, '1970-01-02T00:00')).toEqual([TIME_STEP_RULE_ID]);
      expect(stepSeconds('1970-01-02T04:00')).toBe(100800);
      expect(stepSeconds('04:00')).toBe(14400);
    });

    it('ignores empty answers', () => {
      expect(ruleIds(timeEl('time', 15, '60'), '')).toEqual([]);
    });

    it('reads only complete ISO times, with fractions and zones', () => {
      expect(secondsOfDay('10:07:30.5')).toBe(36450);
      expect(secondsOfDay('2026-11-10T10:07:30.123Z')).toBe(36450);
      expect(secondsOfDay('2026-11-10T10:07:00+02:00')).toBe(36420);
      expect(secondsOfDay('10:99')).toBeNull();
      expect(secondsOfDay('10:07junk')).toBeNull();
      expect(secondsOfDay('2026-11-10T10:07 later')).toBeNull();
      expect(secondsOfDay('x2026-11-10T10:07')).toBeNull();
    });
  });
});
