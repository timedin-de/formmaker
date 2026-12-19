import { dict } from '@shared/helper';
import { describe, expect, it } from 'vitest';
import { createElement, createPage } from './form-factory';
import type { ElementDefinition, GroupElement } from './form.model';
import { pageOf, type FormDocument } from './form-tree';

describe('pageOf', () => {
  const question = createElement('text', 'Name');
  const inner = { ...createElement('group', 'Inner'), children: [question.id] } as GroupElement;
  const outer = { ...createElement('group', 'Outer'), children: [inner.id] } as GroupElement;
  const top = createElement('number', 'Age');
  const first = { ...createPage('First'), children: [top.id] };
  const second = { ...createPage('Second'), children: [outer.id] };

  function formOf(...elements: ElementDefinition[]): FormDocument {
    const map = dict<ElementDefinition>();
    for (const el of elements) map[el.id] = el;
    return { pages: [first, second], elements: map };
  }

  it('finds the page of a root element and of one nested in groups', () => {
    const form = formOf(question, inner, outer, top);
    expect(pageOf(form, top.id)).toBe(first);
    expect(pageOf(form, question.id)).toBe(second);
  });

  it('finds no page for an unknown element or one in a group cycle', () => {
    const a = { ...createElement('group', 'A'), children: [question.id] } as GroupElement;
    const b = { ...createElement('group', 'B'), children: [a.id] } as GroupElement;
    a.children.push(b.id);
    expect(pageOf(formOf(question, a, b), question.id)).toBeUndefined();
    expect(pageOf(formOf(), 'q_unknown')).toBeUndefined();
  });
});
