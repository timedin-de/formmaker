import { conditionGroupReferences, expressionReferences, templateReferences } from '@shared/engine';
import { has, isChoice } from '@shared/helper';
import type { ConditionGroup } from '@shared/model/conditions.model';
import type { ElementDefinition } from '@shared/model/form.model';

/**
 * Collect all field ids that `el` itself depends on (expressions, pipes,
 * defaults, validations, etc.). The children of a group are not included.
 */
export function collectElementRefs(el: ElementDefinition): string[] {
  const refs = new Set<string>();

  const addGroup = (g: ConditionGroup | undefined | null) => {
    if (!g) return;
    conditionGroupReferences(g).forEach((r) => refs.add(r));
  };
  const addRefs = (src: string | undefined) => {
    if (src) templateReferences(src).forEach((r) => refs.add(r));
  };
  const addExpr = (src: string | undefined) => {
    if (src) expressionReferences(src).forEach((r) => refs.add(r));
  };

  // Piped strings
  addRefs(el.label);
  addRefs(el.description);
  if (has(el, 'placeholder')) addRefs(el.placeholder);

  // Enabled-when condition (element/group visibility)
  addGroup(el.enabledWhen);

  // Validations (message pipes, custom expression)
  if (has(el, 'validations')) {
    for (const v of el.validations) {
      addRefs(v.message);
      addExpr(v.expression);
    }
  }

  // Default value
  if (has(el, 'defaultValue') && el.defaultValue) {
    const dv = el.defaultValue;
    if (dv.kind === 'expression') addExpr(dv.expression);
    if (dv.kind === 'fromField') refs.add(dv.fieldId);
  }

  // Choice option labels can be piped.
  if (isChoice(el)) {
    for (const opt of el.options) addRefs(opt.label);
  }

  return [...refs];
}
