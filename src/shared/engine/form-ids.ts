import { dict } from '@shared/helper';
import { elementId, type ElementId, type FormDocument, type FormElements } from '@shared/model';
import { renameReferences } from './expression/lexer';
import { renameTemplateReferences } from './expression/template';
import { conditionReferenceSites, elementReferenceSites, type ReferenceSite } from './references';

/**
 * Gives every element and page of `form` a fresh generated id, in place, and points every
 * reference at it: page and group children, conditions, `fromField` defaults, field names in
 * expressions and `{{…}}` pipes. Imported ids may be anything an author or tool wrote, so
 * this keeps them from clashing with the generated ones. Option and rule ids stay: they only
 * need to be unique within their element, and expressions may compare answers to option ids
 * as plain strings. Expects a form whose expressions can be read (see `importFormSchema`).
 */
export function regenerateIds<T extends FormDocument>(form: T): T {
  const names = dict<ElementId>();
  for (const id of Object.keys(form.elements)) names[id] = elementId('q');

  const rename = (site: ReferenceSite): void => {
    if (site.kind === 'field') site.set(names[site.value] ?? site.value);
    else if (site.kind === 'template') site.set(renameTemplateReferences(site.value, names));
    // Blank expressions are not checked on import (see `importFormSchema`), so keep them as is.
    else if (site.value.trim()) site.set(renameReferences(site.value, names));
  };

  const elements: FormElements = dict();
  for (const el of Object.values(form.elements)) {
    elementReferenceSites(el).forEach(rename);
    if (el.type === 'group') el.children = el.children.map((id) => names[id] ?? id);
    el.id = names[el.id];
    elements[el.id] = el;
  }
  (form as FormDocument).elements = elements;

  for (const page of form.pages) {
    page.id = elementId('page');
    page.children = page.children.map((id) => names[id] ?? id);
    if (page.enabledWhen) conditionReferenceSites(page.enabledWhen, []).forEach(rename);
  }
  return form;
}
