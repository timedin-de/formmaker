import {
  createElement,
  type QuestionDefinition,
  type QuestionType,
  type TimeElement,
} from '@shared/model';
import { describe, expect, it } from 'vitest';
import { defaultAnswer } from './default-answer';

const el = <T extends QuestionDefinition>(type: QuestionType, extra: Partial<T> = {}) =>
  ({ ...createElement(type, 'Q'), ...extra }) as T;

describe('defaultAnswer', () => {
  it('keeps defaults that already fit', () => {
    expect(defaultAnswer(el('text'), 'Hi')).toBe('Hi');
    expect(defaultAnswer(el('text'), 3)).toBe(3);
    expect(defaultAnswer(el('number'), 4.5)).toBe(4.5);
    expect(defaultAnswer(el('date'), '2026-12-04')).toBe('2026-12-04');
    expect(defaultAnswer(el('time'), '09:30')).toBe('09:30');
    expect(defaultAnswer(el('boolean'), null)).toBeNull();
  });

  it('turns numeric text into a number', () => {
    expect(defaultAnswer(el('number'), ' 12 ')).toBe(12);
    expect(defaultAnswer(el('number'), '')).toBeNull();
    expect(defaultAnswer(el('number'), 'twelve')).toBeNull();
  });

  it('takes dates and times from a local date-time', () => {
    expect(defaultAnswer(el('date'), '2026-12-04T09:30')).toBe('2026-12-04');
    expect(defaultAnswer(el('time'), '2026-12-04T09:30')).toBe('09:30');
    expect(defaultAnswer(el('dateTime'), '2026-12-04T09:30:00')).toBe('2026-12-04T09:30');
    expect(defaultAnswer(el('dateTime'), '2026-12-04T09:30:15.250')).toBe('2026-12-04T09:30');
    expect(defaultAnswer(el('time'), '09:30:15.250')).toBe('09:30');
  });

  it('reads a zoned timestamp, as now() gives it, in local time', () => {
    const now = new Date(2026, 11, 4, 9, 30, 15);
    const iso = now.toISOString();

    expect(defaultAnswer(el('date'), iso)).toBe('2026-12-04');
    expect(defaultAnswer(el('time'), iso)).toBe('09:30');
    expect(defaultAnswer(el('dateTime'), iso)).toBe('2026-12-04T09:30');
    const seconds = el<TimeElement>('time', { timeInterval: { value: 1, multiplier: '1' } });
    expect(defaultAnswer(seconds, iso)).toBe('09:30:15');
  });

  it('reads a zoned timestamp in a given time zone, such as the respondent’s', () => {
    const utc = '2026-12-20T23:00:00Z';
    expect(defaultAnswer(el('dateTime'), utc, 'Asia/Tokyo')).toBe('2026-12-21T08:00');
    expect(defaultAnswer(el('date'), utc, 'Asia/Tokyo')).toBe('2026-12-21');
    expect(defaultAnswer(el('time'), utc, 'America/New_York')).toBe('18:00');
    // Summer time of the zone at that moment, not of today.
    expect(defaultAnswer(el('time'), '2026-07-01T12:00:00Z', 'Europe/Berlin')).toBe('14:00');
    // A wall-clock value has no zone to convert from.
    expect(defaultAnswer(el('dateTime'), '2026-12-20T23:00', 'Asia/Tokyo')).toBe(
      '2026-12-20T23:00',
    );
  });

  it('rounds times down to the interval', () => {
    const quarter = el<TimeElement>('time', { timeInterval: { value: 15, multiplier: '60' } });
    expect(defaultAnswer(quarter, '09:44')).toBe('09:30');
    expect(defaultAnswer(quarter, '23:59:59')).toBe('23:45');
    const hours = el<TimeElement>('dateTime', { timeInterval: { value: 2, multiplier: '3600' } });
    expect(defaultAnswer(hours, '2026-12-04T09:30')).toBe('2026-12-04T08:00');
    // Date-time steps count from the epoch, like the native picker (see stepSeconds).
    const sevenHours = el<TimeElement>('dateTime', {
      timeInterval: { value: 7, multiplier: '3600' },
    });
    expect(defaultAnswer(sevenHours, '1970-01-02T05:59:59')).toBe('1970-01-02T04:00');
    expect(defaultAnswer(sevenHours, '1969-12-31T18:00')).toBe('1969-12-31T17:00');
  });

  it('drops defaults that do not fit, instead of showing an error', () => {
    const options = [{ id: 'o1', label: 'One' }];
    expect(defaultAnswer(el('date'), 'tomorrow')).toBeNull();
    expect(defaultAnswer(el('time'), '25:00')).toBeNull();
    expect(defaultAnswer(el('time'), '09:99')).toBeNull();
    expect(defaultAnswer(el('dateTime'), '2026-12-04T09:30:75')).toBeNull();
    expect(defaultAnswer(el('time'), '09:30 or later')).toBeNull();
    expect(defaultAnswer(el('date'), '2026-12-04T09:30junk')).toBeNull();
    expect(defaultAnswer(el('dateTime'), '2026-12-04T09:30:00x')).toBeNull();
    expect(defaultAnswer(el('time'), 'xT09:30Z')).toBeNull();
    expect(defaultAnswer(el('boolean'), 'yes')).toBeNull();
    expect(defaultAnswer(el('text'), true)).toBeNull();
    expect(defaultAnswer(el('choice', { options }), 'o2')).toBeNull();
    expect(defaultAnswer(el('scale', { min: 1, max: 5, step: 1 }), 9)).toBeNull();
  });
});
