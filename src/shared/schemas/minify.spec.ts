import { emptyConditionGroup } from '@shared/model/conditions.model';
import { createElement, createPage } from '@shared/model/form-factory';
import { importFormSchema, minifyForm } from '@shared/schemas';
import { newForm, when } from '@test/helper';

function formOf(...elements: ReturnType<typeof createElement>[]) {
  const page = { ...createPage('Page 1'), children: elements.map((el) => el.id) };
  return {
    ...newForm('Minified'),
    pages: [page],
    elements: Object.fromEntries(elements.map((el) => [el.id, el])),
  };
}

describe('minifyForm', () => {
  it('leaves out the fields import fills in', () => {
    const el = { ...createElement('text', 'Name'), enabledWhen: emptyConditionGroup() };
    const form = formOf(el);
    form.pages[0]!.enabledWhen = emptyConditionGroup();

    const minified = minifyForm(form);

    expect(minified.elements[el.id]).toEqual({ id: el.id, type: 'text', label: 'Name' });
    expect(minified.pages[0]).toEqual({
      id: form.pages[0]!.id,
      title: 'Page 1',
      children: [el.id],
    });
  });

  it('keeps the fields that differ from their defaults', () => {
    const el = {
      ...createElement('longText', 'Notes'),
      width: 6,
      required: true,
      rows: 8,
    };

    expect(minifyForm(formOf(el)).elements[el.id]).toEqual({
      id: el.id,
      type: 'longText',
      label: 'Notes',
      width: 6,
      required: true,
      rows: 8,
    });
  });

  it('leaves the empty lists out of conditions', () => {
    const inner = when('q_inner', 'no');
    const el = {
      ...createElement('boolean', 'Agree'),
      enabledWhen: { ...when('q_other', 'yes'), groups: [inner] },
    };

    expect(minifyForm(formOf(el)).elements[el.id]?.enabledWhen).toEqual({
      logic: 'all',
      conditions: when('q_other', 'yes').conditions,
      groups: [{ logic: 'all', conditions: inner.conditions }],
    });
  });

  it('imports back to the same form', () => {
    const file = createElement('file', 'Upload');
    const time = { ...createElement('time', 'When'), required: true };
    const choice = createElement('multiChoice', 'Pick');
    const group = {
      ...createElement('group', 'Box'),
      collapsible: true,
      enabledWhen: { logic: 'any' as const, conditions: [], groups: [when('q_x', 'y')] },
    };
    const form = importFormSchema.parse(formOf(file, time, choice, group));

    expect(importFormSchema.parse(JSON.parse(JSON.stringify(minifyForm(form))))).toEqual(form);
  });
});
