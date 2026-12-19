import { evaluateVisibility, interpolateTemplate, templateValues } from '@shared/engine';
import { dict, has } from '@shared/helper';
import { childrenOf, walkElements } from '@shared/model/form-tree';
import type { ElementDefinition, FormDefinition, PageDefinition } from '@shared/model/form.model';
import type { FieldValue, ValuesMap } from '@shared/model/values.model';

export interface ElementView {
  id: string;
  element: ElementDefinition;
  /** False when its own condition fails or its page or a group around it is hidden. */
  visible: boolean;
  label: string;
  description: string;
  placeholder: string;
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
  /** The answers of shown questions: what is submitted and what validation rules read. */
  shownValues: ValuesMap;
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

    if (!this.form) return { pages, byId, shownValues: dict<FieldValue>() };

    const form = this.form;
    const { hidden, values: shownValues } = evaluateVisibility(form, values);
    // Like conditions, piped texts read the answers of hidden questions as empty.
    const display = templateValues(shownValues, form.elements);
    const evaluate = (el: ElementDefinition) =>
      this.evaluateElement(el, !hidden.has(el.id), values, display);
    for (const page of form.pages) {
      const views: ElementView[] = [];
      for (const el of childrenOf(form, page)) {
        const view = evaluate(el);
        views.push(view);
        byId.set(el.id, view);
        if (el.type === 'group') {
          walkElements(form, (child) => byId.set(child.id, evaluate(child)), el);
        }
      }
      pages.push({ page, visible: !hidden.has(page.id), elements: views });
    }

    return { pages, byId, shownValues };
  }

  /** `display` holds the values as templates show them (option labels instead of ids). */
  private evaluateElement(
    el: ElementDefinition,
    visible: boolean,
    values: ValuesMap,
    display: ValuesMap,
  ): ElementView {
    const label = interpolateTemplate(el.label, display);
    const description = el.description ? interpolateTemplate(el.description, display) : '';
    const placeholder = has(el, 'placeholder') ? interpolateTemplate(el.placeholder, display) : '';

    return {
      id: el.id,
      element: el,
      visible,
      label,
      description,
      placeholder,
      value: values[el.id] ?? null,
    };
  }
}
