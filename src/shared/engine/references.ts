import { has } from '@shared/helper';
import type { ConditionGroup, ElementDefinition } from '@shared/model';
import { expressionReferences } from './expression/evaluator';
import { templateReferences } from './expression/template';

/**
 * A place in an element (or page) that may refer to other elements: a field id, a piped
 * `{{…}}` text or an expression. `path` locates it below its owner, `set` replaces it.
 */
export interface ReferenceSite {
  kind: 'field' | 'template' | 'expression';
  path: (string | number)[];
  value: string;
  set(value: string): void;
}

/**
 * Every place of `el` that may refer to other elements. The children of a group are not
 * included: they are its parts, not references.
 */
export function elementReferenceSites(el: ElementDefinition): ReferenceSite[] {
  const sites: ReferenceSite[] = [];
  /** Adds `target[key]` if it is a string; `at` is the path of `target` below `el`. */
  const add = <T extends object, K extends keyof T & string>(
    kind: ReferenceSite['kind'],
    target: T,
    key: K,
    at: (string | number)[] = [],
  ): void => {
    const value = target[key];
    if (typeof value !== 'string') return;
    sites.push({
      kind,
      path: [...at, key],
      value,
      set: (next) => ((target[key] as string) = next),
    });
  };

  add('template', el, 'label');
  add('template', el, 'description');
  if (has(el, 'placeholder')) add('template', el, 'placeholder');
  if (has(el, 'validations')) {
    el.validations.forEach((rule, i) => {
      add('template', rule, 'message', ['validations', i]);
      add('expression', rule, 'expression', ['validations', i]);
    });
  }
  if (has(el, 'defaultValue') && el.defaultValue) {
    const dv = el.defaultValue;
    if (dv.kind === 'expression') add('expression', dv, 'expression', ['defaultValue']);
    if (dv.kind === 'fromField') add('field', dv, 'fieldId', ['defaultValue']);
  }
  if (el.enabledWhen) sites.push(...conditionReferenceSites(el.enabledWhen, ['enabledWhen']));
  return sites;
}

/** The field ids `sites` read, each once. */
export function referencedIds(sites: ReferenceSite[]): string[] {
  const refs = new Set<string>();
  for (const { kind, value } of sites) {
    if (kind === 'field') refs.add(value);
    else if (kind === 'template') templateReferences(value).forEach((r) => refs.add(r));
    else expressionReferences(value).forEach((r) => refs.add(r));
  }
  return [...refs];
}

/** The field ids the validation rules of `el` read: custom expressions and piped messages. */
export function collectValidationRefs(el: ElementDefinition): string[] {
  return referencedIds(elementReferenceSites(el).filter((s) => s.path[0] === 'validations'));
}

/** The field ids `group` and its nested groups test or compare with; unset ones are left out. */
export function conditionReferenceSites(
  group: ConditionGroup,
  path: (string | number)[],
): ReferenceSite[] {
  const sites: ReferenceSite[] = [];
  const field = (target: { fieldId: string }, at: (string | number)[]): void => {
    if (!target.fieldId) return;
    sites.push({
      kind: 'field',
      path: at,
      value: target.fieldId,
      set: (next) => (target.fieldId = next),
    });
  };
  group.conditions.forEach((c, i) => {
    const at = [...path, 'conditions', i];
    field(c, [...at, 'fieldId']);
    if (c.operand?.kind === 'field') field(c.operand, [...at, 'operand', 'fieldId']);
    if (c.operandTo?.kind === 'field') field(c.operandTo, [...at, 'operandTo', 'fieldId']);
  });
  group.groups.forEach((g, i) => sites.push(...conditionReferenceSites(g, [...path, 'groups', i])));
  return sites;
}
