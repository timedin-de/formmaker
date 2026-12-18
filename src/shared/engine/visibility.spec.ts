import type { ConditionGroup } from '@shared/model/conditions.model';
import { choice, documentFromTree, group, page, text, when } from '@test/helper/forms';
import { describe, expect, it } from 'vitest';
import { evaluateVisibility } from './visibility';

function isEmpty(fieldId: string): ConditionGroup {
  return { logic: 'all', conditions: [{ fieldId, operator: 'isEmpty' }], groups: [] };
}

/** Page A asks "More?"; page B (A = yes) asks again; page C (B = yes) asks the last question. */
const chain = documentFromTree([
  page('pA', [choice('a')]),
  page('pB', [choice('b')], when('a', 'yes')),
  page('pC', [text('c')], when('b', 'yes')),
]);

describe('evaluateVisibility', () => {
  it('shows every page of a chain answered with yes', () => {
    const result = evaluateVisibility(chain, { a: 'yes', b: 'yes', c: 'done' });
    expect([...result.hidden]).toEqual([]);
    expect(result.values).toEqual({ a: 'yes', b: 'yes', c: 'done' });
  });

  it('skips the rest of a chain when an earlier answer changes to no', () => {
    const result = evaluateVisibility(chain, { a: 'no', b: 'yes', c: 'done' });
    expect([...result.hidden].sort()).toEqual(['b', 'c', 'pB', 'pC']);
    expect(result.values).toEqual({ a: 'no' });
  });

  it('counts answers in a hidden group as empty', () => {
    const form = documentFromTree([
      page('p1', [
        choice('a'),
        group('g', [choice('b')], when('a', 'yes')),
        text('c', { enabledWhen: when('b', 'yes') }),
      ]),
    ]);
    const result = evaluateVisibility(form, { a: 'no', b: 'yes', c: 'x' });
    expect(result.hidden.has('c')).toBe(true);
    expect(result.values).toEqual({ a: 'no' });
  });

  it('hides everything inside a nested group when an outer group is hidden', () => {
    const form = documentFromTree([
      page('p1', [
        choice('a'),
        group('outer', [group('inner', [text('b')]), text('c')], when('a', 'yes')),
        text('d'),
      ]),
    ]);
    const result = evaluateVisibility(form, { a: 'no', b: 'x', c: 'y', d: 'z' });
    expect([...result.hidden].sort()).toEqual(['b', 'c', 'inner', 'outer']);
    expect(result.values).toEqual({ a: 'no', d: 'z' });
  });

  it('hides a question in a shown nested group by its own condition', () => {
    const form = documentFromTree([
      page('p1', [
        choice('a'),
        group('outer', [group('inner', [text('b', { enabledWhen: when('a', 'yes') })])]),
      ]),
    ]);
    const result = evaluateVisibility(form, { a: 'no', b: 'x' });
    expect([...result.hidden]).toEqual(['b']);
  });

  it('counts the answer of a hidden question as empty', () => {
    const form = documentFromTree([
      page('p1', [
        choice('a'),
        choice('b', { enabledWhen: when('a', 'yes') }),
        text('c', { enabledWhen: isEmpty('b') }),
      ]),
    ]);
    expect(evaluateVisibility(form, { a: 'no', b: 'yes' }).hidden.has('c')).toBe(false);
  });

  it('applies a later hidden question to a condition that reads it', () => {
    const form = documentFromTree([
      page('p1', [text('early', { enabledWhen: when('b', 'yes') }), choice('a')]),
      page('p2', [choice('b')], when('a', 'yes')),
    ]);
    const result = evaluateVisibility(form, { early: 'x', a: 'no', b: 'yes' });
    expect(result.hidden.has('early')).toBe(true);
  });

  it('decides the same with only the answers of shown questions, as the server gets them', () => {
    const form = documentFromTree([
      page('p1', [text('early', { enabledWhen: when('b', 'yes') }), choice('a')]),
      page('p2', [choice('b')], when('a', 'yes')),
      page('p3', [text('c')], when('b', 'yes')),
    ]);
    for (const a of ['yes', 'no']) {
      const runner = evaluateVisibility(form, { early: 'x', a, b: 'yes', c: 'y' });
      const server = evaluateVisibility(form, runner.values);
      expect(server.hidden).toEqual(runner.hidden);
    }
  });

  it('stops on conditions that contradict each other', () => {
    const form = documentFromTree([
      page('p1', [
        text('a', { enabledWhen: isEmpty('b') }),
        text('b', { enabledWhen: isEmpty('a') }),
      ]),
    ]);
    expect(() => evaluateVisibility(form, { a: 'x', b: 'y' })).not.toThrow();
  });
});
