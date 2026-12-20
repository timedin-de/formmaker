import type * as z from 'zod/mini';
import { dict } from '../helper';
import type {
  ElementDefinition,
  FormDefinition,
  FormElements,
  PageDefinition,
  SaveFormDefinition,
} from '../model';
import type { ConditionGroup } from '../model/conditions.model';
import { elementDefinitionSchema } from './elements';
import { pageDefinitionSchema } from './form';

/** Values an optional field stands for when it is missing, so a minified form can leave them out. */
const IMPLIED_ELEMENT_VALUES: Partial<Record<string, unknown>> = { inputType: 'text', rows: 4 };

export type MinifiedForm<T extends FormDefinition | SaveFormDefinition> = Omit<
  T,
  'pages' | 'elements'
> & {
  pages: Partial<PageDefinition>[];
  elements: Record<string, Partial<ElementDefinition>>;
};

function isEmptyGroup(group: ConditionGroup | undefined): boolean {
  return !!group && !group.conditions.length && !group.groups.length;
}

/** `group` and its nested groups without empty `conditions` and `groups` lists. */
function minifyConditionGroup(group: ConditionGroup): Partial<ConditionGroup> {
  return {
    logic: group.logic,
    ...(group.conditions.length ? { conditions: group.conditions } : {}),
    ...(group.groups.length
      ? { groups: group.groups.map((g) => minifyConditionGroup(g) as ConditionGroup) }
      : {}),
  };
}

/**
 * `value` without the fields that parsing with `schema` fills back in as they are: the
 * schema defaults (`width: 1`, `required: false`, `defaultValue: null`, …), an empty
 * `enabledWhen` and the empty lists inside one. Fields in `keep` stay.
 */
function withoutDefaults<T extends object>(
  value: T,
  schema: z.ZodMiniType<T>,
  keep: readonly string[],
  implied: Partial<Record<string, unknown>> = {},
): Partial<T> {
  const result: Record<string, unknown> = Object.assign(dict<unknown>(), value);
  if (isEmptyGroup(result['enabledWhen'] as ConditionGroup | undefined))
    delete result['enabledWhen'];
  const parsed = schema.safeParse(result);
  // A value the schema rejects is exported as it is, to show up when it is imported.
  if (!parsed.success) return result as Partial<T>;
  const expected = JSON.stringify(parsed.data);
  for (const key of Object.keys(result)) {
    if (keep.includes(key)) continue;
    if (key in implied && implied[key] === result[key]) {
      delete result[key];
      continue;
    }
    const { [key]: _omitted, ...rest } = result;
    const without = schema.safeParse(rest);
    if (without.success && JSON.stringify(without.data) === expected) delete result[key];
  }
  const enabledWhen = result['enabledWhen'] as ConditionGroup | undefined;
  if (enabledWhen) result['enabledWhen'] = minifyConditionGroup(enabledWhen);
  return result as Partial<T>;
}

/**
 * `form` without the page and element fields that import restores on its own (see
 * `importFormSchema`), for a smaller export file. Importing the result gives back `form`,
 * except that empty conditions and the implied `inputType`/`rows` stay unset.
 */
export function minifyForm<T extends FormDefinition | SaveFormDefinition>(
  form: T,
): MinifiedForm<T> {
  const elements = dict<Partial<ElementDefinition>>();
  for (const [key, el] of Object.entries(form.elements as FormElements)) {
    elements[key] = withoutDefaults(
      el,
      elementDefinitionSchema,
      ['id', 'type', 'label'],
      IMPLIED_ELEMENT_VALUES,
    );
  }
  return {
    ...form,
    pages: form.pages.map((page) => withoutDefaults(page, pageDefinitionSchema, ['id', 'title'])),
    elements,
  };
}
