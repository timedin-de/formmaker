import { dict } from '@shared/helper';
import {
  type ChoiceElement,
  type ConditionGroup,
  type ElementDefinition,
  FORM_SCHEMA_VERSION,
  type FormDefinition,
  type FormDocument,
  type GroupElement,
  type PageDefinition,
  type QuestionDefinition,
  type TextElement,
  elementId,
  uuid,
} from '@shared/model';
import { createElement, createPage } from '@shared/model/form-factory';

const namedIds = new Map<string, string>();

/** The generated element id that stands for `name` in specs: the same one every call. */
export function id(name: string): string {
  let generated = namedIds.get(name);
  if (!generated) namedIds.set(name, (generated = elementId('q')));
  return generated;
}

export function newForm(name = 'Untitled form'): FormDefinition {
  const now = new Date().toISOString();
  return {
    id: uuid(),
    name,
    status: 'draft',
    schemaVersion: FORM_SCHEMA_VERSION,
    createdAt: now,
    updatedAt: now,
    pages: [createPage()],
    elements: {},
  };
}

/** A group with its children inline, for describing forms in specs. */
export type GroupNode = Omit<GroupElement, 'children'> & { elements: ElementNode[] };
export type ElementNode = Exclude<ElementDefinition, GroupElement> | GroupNode;
/** A page with its root elements inline, for describing forms in specs. */
export type PageNode = Omit<PageDefinition, 'children'> & { elements: ElementNode[] };

/** `group` with the given children; any `children` it already has are replaced. */
export function groupNode(group: GroupElement, elements: ElementNode[]): GroupNode {
  return { ...group, elements };
}

/** `page` with the given root elements; any `children` it already has are replaced. */
export function pageNode(page: PageDefinition, elements: ElementNode[]): PageNode {
  return { ...page, elements };
}

/** Builds the pages and element map of a form from pages with inline children. */
export function documentFromTree(pages: PageNode[]): FormDocument {
  const elements = dict<ElementDefinition>();
  const add = (nodes: ElementNode[]): string[] =>
    nodes.map((node) => {
      if (node.type === 'group') {
        const { elements: nested, ...group } = node;
        elements[node.id] = { ...group, children: add(nested) };
      } else {
        elements[node.id] = node;
      }
      return node.id;
    });
  return {
    pages: pages.map(({ elements: nodes, ...page }) => ({ ...page, children: add(nodes) })),
    elements,
  };
}

/** A text question with readable id and label, for `documentFromTree`. */
export function text(id: string, extra: Partial<TextElement> = {}): TextElement {
  return {
    id,
    type: 'text',
    label: id,
    description: undefined,
    width: 12,
    required: false,
    validations: [],
    readonly: false,
    defaultValue: null,
    placeholder: '',
    ...extra,
  };
}

/** A question of any type with readable id and label, as `createElement` makes it. */
export function question<T extends QuestionDefinition>(
  id: string,
  type: T['type'],
  extra: Partial<T> = {},
): T {
  return { ...createElement(type, id), id, ...extra } as T;
}

/** A choice question with the options `yes` and `no`. */
export function choice(id: string, extra: Partial<ChoiceElement> = {}): ChoiceElement {
  return {
    id,
    type: 'choice',
    label: id,
    description: undefined,
    width: 12,
    required: false,
    validations: [],
    readonly: false,
    defaultValue: null,
    options: [
      { id: 'yes', label: 'Yes' },
      { id: 'no', label: 'No' },
    ],
    ...extra,
  };
}

export function group(
  id: string,
  elements: ElementNode[],
  enabledWhen?: ConditionGroup,
): GroupNode {
  return {
    id,
    type: 'group',
    label: id,
    description: undefined,
    width: 12,
    defaultValue: null,
    collapsible: false,
    elements,
    enabledWhen,
  };
}

export function page(id: string, elements: ElementNode[], enabledWhen?: ConditionGroup): PageNode {
  return { id, title: id, subtitle: '', elements, enabledWhen };
}

/** Visible when `fieldId` equals `value`. */
export function when(fieldId: string, value: string): ConditionGroup {
  return {
    logic: 'all',
    conditions: [{ fieldId, operator: 'eq', operand: { kind: 'literal', value } }],
    groups: [],
  };
}

/** A new form whose pages and elements come from `pages`. */
export function formWith(pages: PageNode[], name?: string): FormDefinition {
  return { ...newForm(name), ...documentFromTree(pages) };
}

export function addToGroup(
  element: ElementDefinition | ElementDefinition[],
  group: GroupElement | PageDefinition,
  form: FormDefinition,
) {
  if (Array.isArray(element)) return element.forEach((e) => addToGroup(e, group, form));

  group.children.push(element.id);
  form.elements[element.id] = element;
}

export function getElements(group: GroupElement | PageDefinition, form: FormDefinition) {
  return group.children.map((id) => form.elements[id]);
}
