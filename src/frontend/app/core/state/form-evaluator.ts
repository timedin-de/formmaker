import { evalConditionGroup, interpolateTemplate, templateValues } from '@shared/engine';
import { has, isChoice } from '@shared/helper';
import { childrenOf, walkElements } from '@shared/model/form-tree';
import type { ElementDefinition, FormDefinition, PageDefinition } from '@shared/model/form.model';
import type { FieldValue, ValuesMap } from '@shared/model/values.model';

export interface ElementView {
  id: string;
  element: ElementDefinition;
  visible: boolean;
  label: string;
  description: string;
  placeholder: string;
  optionLabels: Record<string, string> | undefined;
  /** resolved formula value for computed fields / applied dynamic value. */
  value: FieldValue;
}

export interface PageView {
  page: PageDefinition;
  visible: boolean;
  elements: ElementView[];
}

export interface FormEvaluation {
  pages: PageView[];
  byId: Map<string, ElementView>;
}

/** Evaluates a form against a set of raw field values. */
export class FormEvaluator {
  constructor(private form?: FormDefinition) {}

  setForm(form: FormDefinition): void {
    this.form = form;
  }

  compute(values: ValuesMap): FormEvaluation {
    const byId = new Map<string, ElementView>();
    const pages: PageView[] = [];

    if (!this.form)
      return {
        pages,
        byId,
      };

    const form = this.form;
    const display = templateValues(values, form.elements);
    for (const page of form.pages) {
      const pageVisible = evalConditionGroup(page.enabledWhen, values);
      const views: ElementView[] = [];
      for (const el of childrenOf(form, page)) {
        const view = this.evaluateElement(el, values, display);
        views.push(view);
        byId.set(el.id, view);
        if (el.type === 'group') {
          walkElements(
            form,
            (child) => byId.set(child.id, this.evaluateElement(child, values, display)),
            el,
          );
        }
      }
      pages.push({ page, visible: pageVisible, elements: views });
    }

    return { pages, byId };
  }

  /** `display` holds the values as templates show them (option labels instead of ids). */
  private evaluateElement(
    el: ElementDefinition,
    values: ValuesMap,
    display: ValuesMap,
  ): ElementView {
    const visible = evalConditionGroup(el.enabledWhen, values);
    const label = interpolateTemplate(el.label, display);
    const description = el.description ? interpolateTemplate(el.description, display) : '';
    const placeholder = has(el, 'placeholder') ? interpolateTemplate(el.placeholder, display) : '';
    const optionLabels = isChoice(el)
      ? Object.fromEntries(el.options.map((o) => [o.id, interpolateTemplate(o.label, display)]))
      : undefined;

    return {
      id: el.id,
      element: el,
      visible,
      label,
      description,
      placeholder,
      optionLabels,
      value: values[el.id] ?? null,
    };
  }
}
