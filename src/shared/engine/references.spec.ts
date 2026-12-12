import type { ConditionGroup } from '@shared/model';
import { describe, expect, it } from 'vitest';
import { conditionReferenceSites } from './references';

describe('conditionReferenceSites', () => {
  const group = (): ConditionGroup => ({
    logic: 'all',
    conditions: [
      { fieldId: 'a', operator: 'eq', operand: { kind: 'field', fieldId: 'b' } },
      { fieldId: 'c', operator: 'in', operand: { kind: 'literal', value: [1, 2] } },
      { fieldId: '', operator: 'isEmpty' },
    ],
    groups: [{ logic: 'any', conditions: [{ fieldId: 'd', operator: 'isEmpty' }], groups: [] }],
  });

  it('lists the field ids of both sides and nested groups with their paths, not unset ones', () => {
    const sites = conditionReferenceSites(group(), ['enabledWhen']);

    expect(sites.map(({ kind, path, value }) => ({ kind, path, value }))).toEqual([
      { kind: 'field', path: ['enabledWhen', 'conditions', 0, 'fieldId'], value: 'a' },
      { kind: 'field', path: ['enabledWhen', 'conditions', 0, 'operand', 'fieldId'], value: 'b' },
      { kind: 'field', path: ['enabledWhen', 'conditions', 1, 'fieldId'], value: 'c' },
      { kind: 'field', path: ['enabledWhen', 'groups', 0, 'conditions', 0, 'fieldId'], value: 'd' },
    ]);
  });

  it('replaces the id in the condition through `set`', () => {
    const g = group();
    conditionReferenceSites(g, [])[1].set('x');

    expect(g.conditions[0].operand).toEqual({ kind: 'field', fieldId: 'x' });
  });
});
