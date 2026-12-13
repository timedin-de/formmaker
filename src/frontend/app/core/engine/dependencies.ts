import {
  elementReferenceSites,
  expressionReferences,
  templateReferences,
  type ReferenceSite,
} from '@shared/engine';
import type { ElementDefinition } from '@shared/model/form.model';

/**
 * Collect all field ids that `el` itself depends on (expressions, pipes,
 * defaults, validations, etc.). The children of a group are not included.
 */
export function collectElementRefs(el: ElementDefinition): string[] {
  return referencedIds(elementReferenceSites(el));
}

/** The field ids the validation rules of `el` read: custom expressions and piped messages. */
export function collectValidationRefs(el: ElementDefinition): string[] {
  return referencedIds(elementReferenceSites(el).filter((s) => s.path[0] === 'validations'));
}

function referencedIds(sites: ReferenceSite[]): string[] {
  const refs = new Set<string>();
  for (const { kind, value } of sites) {
    if (kind === 'field') refs.add(value);
    else if (kind === 'template') templateReferences(value).forEach((r) => refs.add(r));
    else expressionReferences(value).forEach((r) => refs.add(r));
  }
  return [...refs];
}
