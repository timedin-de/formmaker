import { elementReferenceSites, expressionReferences, templateReferences } from '@shared/engine';
import type { ElementDefinition } from '@shared/model/form.model';

/**
 * Collect all field ids that `el` itself depends on (expressions, pipes,
 * defaults, validations, etc.). The children of a group are not included.
 */
export function collectElementRefs(el: ElementDefinition): string[] {
  const refs = new Set<string>();
  for (const { kind, value } of elementReferenceSites(el)) {
    if (kind === 'field') refs.add(value);
    else if (kind === 'template') templateReferences(value).forEach((r) => refs.add(r));
    else expressionReferences(value).forEach((r) => refs.add(r));
  }
  return [...refs];
}
