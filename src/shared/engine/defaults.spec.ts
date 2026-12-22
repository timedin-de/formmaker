import type { DefaultValueDef } from '@shared/model/form.model';
import { choice, formWith, page, question, text, when } from '@test/helper/forms';
import { describe, expect, it } from 'vitest';
import { settleDefaults, settleForm } from './defaults';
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

  it('breaks a reference cycle in form order: a default reads later ones of it as empty', () => {
    // Without that, both answers would double on every pass.
    const form = formWith([
      page('p', [
        text('a', { defaultValue: expr("concat(b, b, 'a')") }),
        text('b', { defaultValue: expr("concat(a, a, 'b')") }),
      ]),
    ]);
    expect(settleDefaults(form, {})).toEqual({ a: 'a', b: 'aab' });
    expect(settleDefaults(form, { a: 'old', b: 'old' })).toEqual({ a: 'a', b: 'aab' });
  });

  it('lets a readonly default of a cycle read the editable answers, wherever they are placed', () => {
    // The server takes editable answers as sent, so a readonly copy must read them.
    const readonlyFirst = formWith([
      page('p', [
        text('a', { readonly: true, defaultValue: from('b') }),
        text('b', { defaultValue: from('a') }),
      ]),
    ]);
    const readonlyLast = formWith([
      page('p', [
        text('b', { defaultValue: from('a') }),
        text('a', { readonly: true, defaultValue: from('b') }),
      ]),
    ]);
    for (const form of [readonlyFirst, readonlyLast]) {
      expect(settleDefaults(form, { b: 'mine' }, { locked: (id) => id === 'b' })).toEqual({
        a: 'mine',
        b: 'mine',
      });
      // Unanswered, the editable default reads the readonly one as empty: both stay empty.
      expect(settleDefaults(form, {})).toEqual({});
    }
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

  it('writes a copy into a text question as text, in the given language', () => {
    const form = formWith([
      page('p', [
        { ...choice('many'), type: 'multiChoice' },
        question('ok', 'boolean'),
        question('day', 'date'),
        text('manyText', { defaultValue: from('many') }),
        text('okText', { defaultValue: from('ok') }),
        text('dayText', { defaultValue: from('day') }),
      ]),
    ]);
    const values = { many: ['yes', 'no'], ok: true, day: '2026-12-20' };
    expect(settleDefaults(form, values)).toMatchObject({
      manyText: 'Yes, No',
      okText: 'Yes',
      dayText: '12/20/2026',
    });
    expect(settleDefaults(form, values, { lang: 'de' })).toMatchObject({
      okText: 'Ja',
      dayText: '20.12.2026',
    });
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

  it('checks the label text of a choice answer before a default uses it', () => {
    const label = 'x'.repeat(1_000_000);
    const form = formWith([
      page('p', [
        { ...choice('many', { options: [{ id: 'y', label }] }), type: 'multiChoice' },
        text('copy', { defaultValue: from('many') }),
        text('joined', { defaultValue: expr("concat(many, '')") }),
        // Its result is short, so only the check of what it reads leaves it empty.
        text('size', { defaultValue: expr('count(many)') }),
      ]),
    ]);
    // Joined, this is longer than a string can be, so joining it would throw.
    const many = Array<string>(600).fill('y');
    expect(settleDefaults(form, { many })).toEqual({ many });
  });

  it('counts the separators of a copied choice answer as text', () => {
    const form = formWith([
      page('p', [
        { ...choice('many', { options: [{ id: 'y', label: 'Y' }] }), type: 'multiChoice' },
        text('copy', { defaultValue: from('many') }),
      ]),
    ]);
    // `Y, Y, … Y`: three characters per item, but one for the last.
    const items = Math.floor((MAX_COMPUTED_TEXT + 2) / 3);
    const fits = Array<string>(items).fill('y');
    expect(settleDefaults(form, { many: fits })['copy']).toHaveLength(items * 3 - 2);
    const many = [...fits, 'y'];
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

describe('settleForm', () => {
  /** `secret` is shown only while `show` is yes; `copy` copies it. */
  const hiddenSource = () =>
    formWith([
      page('p', [
        choice('show'),
        text('secret', { enabledWhen: when('show', 'yes') }),
        text('copy', { defaultValue: from('secret') }),
      ]),
    ]);

  it('reads the answer of a hidden question as empty in defaults', () => {
    const form = hiddenSource();
    expect(settleForm(form, { show: 'yes', secret: 'x' }).values).toMatchObject({ copy: 'x' });
    const hidden = settleForm(form, { show: 'no', secret: 'x' });
    // The hidden answer itself is kept, so showing the question again brings it back.
    expect(hidden.values).toEqual({ show: 'no', secret: 'x' });
    expect([...hidden.visibility.hidden]).toEqual(['secret']);
  });

  it('evaluates again the defaults whose source was hidden or shown since `previous`', () => {
    const form = hiddenSource();
    const shown = settleForm(form, { show: 'yes', secret: 'x' });
    const hidden = settleForm(
      form,
      { ...shown.values, show: 'no' },
      { previous: shown.visibility.values },
    );
    expect(hidden.values).toMatchObject({ copy: null });
    const again = settleForm(
      form,
      { ...hidden.values, show: 'yes' },
      { previous: hidden.visibility.values },
    );
    expect(again.values).toMatchObject({ copy: 'x' });
  });

  it('decides visibility on the settled values and settles again what that hides', () => {
    // `gate` defaults to no, which hides `secret`, so `copy` reads it as empty.
    const form = formWith([
      page('p', [
        choice('gate', { defaultValue: { kind: 'static', value: 'no' } }),
        text('secret', { enabledWhen: when('gate', 'yes') }),
        text('copy', { defaultValue: from('secret') }),
      ]),
    ]);
    const settled = settleForm(form, { secret: 'x' });
    expect(settled.values).toEqual({ gate: 'no', secret: 'x' });
    expect(settled.visibility.hidden.has('secret')).toBe(true);
  });

  it('settles a reference cycle the same, whatever the defaults held before', () => {
    // The runner settles from its last answers, the server from scratch: both must agree.
    const form = formWith([
      page('p', [
        text('source'),
        text('a', { defaultValue: expr('coalesce(b, source)') }),
        text('b', { defaultValue: from('a') }),
      ]),
    ]);
    const old = settleForm(form, { source: 'old' });
    expect(old.values).toMatchObject({ a: 'old', b: 'old' });
    const changed = settleForm(
      form,
      { ...old.values, source: 'new' },
      { previous: old.visibility.values },
    );
    expect(changed.values).toEqual(settleForm(form, { source: 'new' }).values);
    expect(changed.values).toMatchObject({ a: 'new', b: 'new' });
  });

  it('starts readonly answers empty, as the server does, not from those shown before', () => {
    // `source` is shown while `toggle` is yes or its readonly copy is not empty.
    const form = formWith([
      page('p', [
        choice('toggle'),
        text('source', {
          enabledWhen: {
            logic: 'any',
            conditions: [
              ...when('toggle', 'yes').conditions,
              { fieldId: 'copy', operator: 'isNotEmpty' },
            ],
            groups: [],
          },
        }),
        text('copy', { readonly: true, defaultValue: from('source') }),
      ]),
    ]);
    const shown = settleForm(form, { toggle: 'yes', source: 'yes' });
    expect(shown.values).toMatchObject({ copy: 'yes' });
    const off = settleForm(
      form,
      { ...shown.values, toggle: 'no' },
      { previous: shown.visibility.values },
    );
    const server = settleForm(form, { toggle: 'no' }, { locked: (id) => id !== 'copy' });
    expect(off.values).toMatchObject({ copy: null });
    expect([...off.visibility.hidden]).toEqual(['source']);
    expect([...server.visibility.hidden]).toEqual(['source']);
  });

  it('evaluates readonly defaults on every settle, also when they were hidden before', () => {
    const form = formWith([
      page('p', [
        choice('show'),
        text('copy', {
          readonly: true,
          defaultValue: { kind: 'static', value: 'x' },
          enabledWhen: when('show', 'yes'),
        }),
      ]),
    ]);
    const hidden = settleForm(form, { show: 'no', copy: null });
    const shown = settleForm(
      form,
      { ...hidden.values, show: 'yes' },
      { previous: hidden.visibility.values },
    );
    expect(shown.values).toEqual({ show: 'yes', copy: 'x' });
  });

  it('ends when a default and a condition contradict each other', () => {
    // `a` is shown while `b` is empty, and `b` copies `a`.
    const form = formWith([
      page('p', [
        text('a', {
          enabledWhen: {
            logic: 'all',
            conditions: [{ fieldId: 'b', operator: 'isEmpty' }],
            groups: [],
          },
        }),
        text('b', { defaultValue: from('a') }),
      ]),
    ]);
    expect(settleForm(form, { a: 'x' }).values).toMatchObject({ a: 'x' });
  });
});
