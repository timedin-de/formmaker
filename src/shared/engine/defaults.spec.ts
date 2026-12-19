import type { DefaultValueDef } from '@shared/model/form.model';
import { choice, formWith, page, text } from '@test/helper/forms';
import { describe, expect, it } from 'vitest';
import { settleDefaults } from './defaults';
import { MAX_COMPUTED_TEXT } from './expression/evaluator';

const expr = (expression: string): DefaultValueDef => ({ kind: 'expression', expression });
const from = (fieldId: string): DefaultValueDef => ({ kind: 'fromField', fieldId });

describe('settleDefaults', () => {
  it('applies static, copied and expression defaults to empty fields', () => {
    const form = formWith([
      page('p', [
        text('a', { defaultValue: { kind: 'static', value: 'Hi' } }),
        text('b', { defaultValue: from('a') }),
        text('c', { defaultValue: expr("concat(b, '!')") }),
      ]),
    ]);
    expect(settleDefaults(form, {})).toMatchObject({ a: 'Hi', b: 'Hi', c: 'Hi!' });
  });

  it('resolves defaults that read fields placed later in the form', () => {
    const form = formWith([
      page('p', [
        text('c', { defaultValue: expr("concat(b, '!')") }),
        text('b', { defaultValue: from('a') }),
        text('a', { defaultValue: { kind: 'static', value: 'Hi' } }),
      ]),
    ]);
    expect(settleDefaults(form, {})).toMatchObject({ a: 'Hi', b: 'Hi', c: 'Hi!' });
  });

  it('propagates a change through a chain, but only to defaults that read it', () => {
    const form = formWith([
      page('p', [
        text('a'),
        text('b', { defaultValue: from('a') }),
        text('c', { defaultValue: from('b') }),
        text('d', { defaultValue: expr('now()') }),
      ]),
    ]);
    const before = { a: 'new', b: 'old', c: 'old', d: 'then' };
    expect(settleDefaults(form, before, { changed: ['a'] })).toEqual({
      a: 'new',
      b: 'new',
      c: 'new',
      d: 'then',
    });
  });

  it('applies static defaults only when settling everything', () => {
    const form = formWith([
      page('p', [text('a', { defaultValue: { kind: 'static', value: 'x' } })]),
    ]);
    expect(settleDefaults(form, { a: null }, { changed: ['b'] })).toEqual({ a: null });
    expect(settleDefaults(form, { a: null })).toEqual({ a: 'x' });
  });

  it('keeps locked fields, such as edited or restored answers, and lets others read them', () => {
    const form = formWith([
      page('p', [
        text('a', { defaultValue: { kind: 'static', value: 'default' } }),
        text('b', { defaultValue: from('a') }),
      ]),
    ]);
    const settled = settleDefaults(form, { a: 'mine' }, { locked: (id) => id === 'a' });
    expect(settled).toMatchObject({ a: 'mine', b: 'mine' });
  });

  it('reads its own answer as empty, so settling again changes nothing', () => {
    const form = formWith([
      page('p', [
        text('a', { defaultValue: expr('coalesce(a, 0) + coalesce(b, 0) + 1') }),
        text('b'),
      ]),
    ]);
    const once = settleDefaults(form, { b: 5 });
    expect(once).toEqual({ a: 6, b: 5 });
    expect(settleDefaults(form, once)).toEqual(once);
    expect(settleDefaults(form, once, { changed: ['a'] })).toEqual(once);
  });

  it('ends on a reference cycle', () => {
    const form = formWith([
      page('p', [
        text('a', { defaultValue: expr("concat(b, 'a')") }),
        text('b', { defaultValue: expr("concat(a, 'b')") }),
      ]),
    ]);
    const settled = settleDefaults(form, {});
    expect(settled).toEqual({ a: expect.any(String), b: expect.any(String) });
  });

  it('copies choices as labels and maps them to the options of a choice target', () => {
    const form = formWith([
      page('p', [
        choice('color'),
        text('echo', { defaultValue: from('color') }),
        choice('copy', {
          defaultValue: from('color'),
          options: [
            { id: 'n', label: 'No' },
            { id: 'y', label: 'Yes' },
          ],
        }),
      ]),
    ]);
    expect(settleDefaults(form, { color: 'yes' })).toMatchObject({ echo: 'Yes', copy: 'y' });
  });

  it('formats a copy into a text question with asText', () => {
    const form = formWith([
      page('p', [
        choice('ok'),
        text('t', { defaultValue: from('ok') }),
        choice('c', { defaultValue: from('ok') }),
      ]),
    ]);
    const settled = settleDefaults(form, { ok: 'yes' }, { asText: (_, v) => `<${String(v)}>` });
    expect(settled).toMatchObject({ t: '<Yes>', c: 'yes' });
  });

  it('leaves a default that does not fit its question empty', () => {
    const form = formWith([page('p', [text('a', { defaultValue: expr('unknown(') })])]);
    expect(settleDefaults(form, { a: 'kept?' })).toEqual({ a: null });
  });

  it('leaves a default that computes too much text empty', () => {
    const form = formWith([
      page('p', [
        text('a'),
        text('copy', { defaultValue: from('a') }),
        text('twice', { defaultValue: expr('concat(a, a)') }),
        text('replaced', { defaultValue: expr("replace(a, 'x', a)") }),
        text('size', { defaultValue: expr('length(a)') }),
      ]),
    ]);
    const fits = 'x'.repeat(MAX_COMPUTED_TEXT);
    expect(settleDefaults(form, { a: fits })).toEqual({
      a: fits,
      copy: fits,
      size: MAX_COMPUTED_TEXT,
    });
    const tooLong = `${fits}x`;
    expect(settleDefaults(form, { a: tooLong })).toEqual({
      a: tooLong,
      size: MAX_COMPUTED_TEXT + 1,
    });
  });

  it('leaves a copy of a choice answer with too much label text empty', () => {
    const form = formWith([
      page('p', [
        { ...choice('many'), type: 'multiChoice' },
        text('copy', { defaultValue: from('many') }),
      ]),
    ]);
    const many = Array<string>(MAX_COMPUTED_TEXT).fill('yes');
    expect(settleDefaults(form, { many })).toEqual({ many });
  });

  it('does not change the values passed in', () => {
    const form = formWith([
      page('p', [text('a', { defaultValue: { kind: 'static', value: 'x' } })]),
    ]);
    const values = { a: null };
    settleDefaults(form, values);
    expect(values).toEqual({ a: null });
  });
});
