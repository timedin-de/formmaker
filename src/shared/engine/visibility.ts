import { dict } from '@shared/helper';
import type { ConditionGroup } from '@shared/model/conditions.model';
import { childrenOf, type ElementParent, type FormDocument } from '@shared/model/form-tree';
import type { FieldValue, ValuesMap } from '@shared/model/values.model';
import { evalConditionGroup } from './condition-engine';

export interface Visibility {
  /** Ids of hidden pages and elements: by their own condition or by a hidden page or group. */
  hidden: ReadonlySet<string>;
  /** The answers conditions see: those of hidden elements are left out, so they count as empty. */
  values: ValuesMap;
}

/**
 * Decides which pages and elements are shown. An answer on a hidden page, in a hidden group or
 * of a hidden question counts as empty for every condition, so a chain of flat conditions
 * (A → B → C) collapses like nested ones when an early answer changes. The answers themselves
 * are kept by the caller, so showing a question again brings its answer back.
 *
 * Pages and elements are decided in document order and each decision applies to every later
 * condition. A condition that reads a later element sees the previous pass's decision about
 * it; passes repeat until nothing changes. The runner and the server therefore agree: the
 * server gets only the answers of shown questions, which yields the same result in one pass.
 */
export function evaluateVisibility(form: FormDocument, values: ValuesMap): Visibility {
  // Holds the previous pass's decisions until this pass decides an id again.
  const visible = Object.assign(dict<FieldValue>(), values);
  let hidden = new Set<string>();
  let next = new Set<string>();
  const decide = (id: string, enabledWhen: ConditionGroup | undefined, parentShown: boolean) => {
    const shown = parentShown && evalConditionGroup(enabledWhen, visible);
    if (!shown) {
      next.add(id);
      delete visible[id];
    } else if (Object.hasOwn(values, id)) visible[id] = values[id];
    return shown;
  };
  const visit = (parent: ElementParent, parentShown: boolean): void => {
    for (const el of childrenOf(form, parent)) {
      const shown = decide(el.id, el.enabledWhen, parentShown);
      if (el.type === 'group') visit(el, shown);
    }
  };

  // Bounded: conditions that contradict each other could otherwise flip forever.
  const maxPasses = form.pages.length + Object.keys(form.elements).length + 1;
  for (let pass = 1; ; pass++) {
    for (const page of form.pages) visit(page, decide(page.id, page.enabledWhen, true));
    if (pass >= maxPasses || sameIds(hidden, next)) return { hidden: next, values: visible };
    [hidden, next] = [next, new Set()];
  }
}

function sameIds(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}
