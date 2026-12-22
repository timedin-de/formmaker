import {
  createElement,
  type FieldValue,
  type QuestionDefinition,
  type QuestionType,
  type TimeElement,
} from '@shared/model';
import { describe, expect, it } from 'vitest';
import { answerSchemaFor } from './answer';

const el = <T extends QuestionDefinition>(type: QuestionType, extra: Partial<T> = {}) =>
  ({ ...createElement(type, 'Q'), ...extra }) as T;

const accepts = (q: QuestionDefinition, value: unknown) =>
  answerSchemaFor(q).safeParse(value as FieldValue).success;

const file = {
  name: 'a.pdf',
  size: 1,
  mimeType: 'application/pdf',
  dataUrl: 'data:application/pdf;base64,AA==',
};
const signature = {
  dataUrl: 'data:image/png;base64,AAAA',
  width: 1,
  height: 1,
  mimeType: 'image/png',
};

describe('answerSchemaFor', () => {
  it('accepts null for every question type', () => {
    for (const type of ['text', 'number', 'date', 'time', 'choice', 'file'] as const) {
      expect(accepts(el(type), null)).toBe(true);
    }
  });

  it('checks the primitive type', () => {
    expect(accepts(el('text'), 'hi')).toBe(true);
    expect(accepts(el('text'), true)).toBe(false);
    expect(accepts(el('number'), 3)).toBe(true);
    expect(accepts(el('number'), '3')).toBe(false);
    expect(accepts(el('boolean'), false)).toBe(true);
    expect(accepts(el('boolean'), 'false')).toBe(false);
  });

  it('accepts only ISO dates', () => {
    expect(accepts(el('date'), '2026-11-10')).toBe(true);
    expect(accepts(el('date'), 'March 5')).toBe(false);
    expect(accepts(el('date'), '2026-13-01')).toBe(false);
  });

  it('accepts times with or without seconds for any interval', () => {
    const minutes = el<TimeElement>('time');
    expect(accepts(minutes, '14:05')).toBe(true);
    expect(accepts(minutes, '14:05:00')).toBe(true);
    expect(accepts(minutes, '14:05:00.5')).toBe(false);
    expect(accepts(minutes, '25:00')).toBe(false);
    expect(accepts(minutes, 50400)).toBe(false);

    const seconds = el<TimeElement>('time', { timeInterval: { value: 5, multiplier: '1' } });
    expect(accepts(seconds, '14:05:10')).toBe(true);
    expect(accepts(seconds, '14:05')).toBe(true);
  });

  it('accepts local date times without a zone', () => {
    const q = el<TimeElement>('dateTime');
    expect(accepts(q, '2026-11-10T14:05')).toBe(true);
    expect(accepts(q, '2026-11-10T14:05:00')).toBe(true);
    expect(accepts(q, '2026-11-10')).toBe(false);
  });

  it('accepts only option ids for choices', () => {
    const options = [{ id: 'o1', label: 'One' }];
    expect(accepts(el('choice', { options }), 'o1')).toBe(true);
    expect(accepts(el('choice', { options }), 'One')).toBe(false);
    expect(accepts(el('choice', { options }), ['o1'])).toBe(false);
    expect(accepts(el('multiChoice', { options }), ['o1'])).toBe(true);
    expect(accepts(el('multiChoice', { options }), 'o1')).toBe(false);
    expect(accepts(el('choice', { options: [] }), 'o1')).toBe(false);
  });

  it('keeps scale answers in range and on the step', () => {
    const q = el('scale', { min: 1, max: 5, step: 2 });
    expect(accepts(q, 3)).toBe(true);
    expect(accepts(q, 2)).toBe(false);
    expect(accepts(q, 7)).toBe(false);
  });

  it('accepts scale values as the runner rounds them', () => {
    const q = el('scale', { min: 0, max: 1, step: 0.125 });
    expect(accepts(q, 0.38)).toBe(true);
    expect(accepts(q, 0.375)).toBe(false);
  });

  it('checks file and signature payloads', () => {
    expect(accepts(el('file'), [file])).toBe(true);
    expect(accepts(el('file'), ['a.pdf'])).toBe(false);
    expect(accepts(el('signature'), signature)).toBe(true);
    expect(accepts(el('signature'), [file])).toBe(false);
  });
});
