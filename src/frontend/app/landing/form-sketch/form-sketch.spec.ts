import { TestBed } from '@angular/core/testing';
import { createElement, createPage } from '@shared/model';
import type { FormDefinition } from '@shared/model/form.model';
import { addToGroup } from '@test/helper';
import { describe, expect, it } from 'vitest';
import { FormSketch } from './form-sketch';

function makeForm(): FormDefinition {
  return {
    id: '1',
    name: 'Demo',
    status: 'draft',
    schemaVersion: 2,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    pages: [createPage(), createPage()],
    elements: {},
  };
}

async function render(form: FormDefinition): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(FormSketch);
  fixture.componentRef.setInput('form', form);
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

const types = (host: HTMLElement) =>
  [...host.querySelectorAll('.element')].map((el) => el.getAttribute('data-type'));

describe('FormSketch', () => {
  it('draws the elements of the first page in order, with groups flattened', async () => {
    const form = makeForm();
    const group = createElement('group', '');
    addToGroup(createElement('text', ''), form.pages[0], form);
    addToGroup(group, form.pages[0], form);
    if (group.type === 'group') addToGroup(createElement('signature', ''), group, form);
    addToGroup(createElement('date', ''), form.pages[1], form);

    expect(types(await render(form))).toEqual(['text', 'signature']);
  });

  it('draws one step per scale value', async () => {
    const form = makeForm();
    const scale = createElement('scale', '');
    if (scale.type === 'scale') Object.assign(scale, { min: 1, max: 4, step: 1 });
    addToGroup(scale, form.pages[0], form);

    expect((await render(form)).querySelectorAll('.step')).toHaveLength(4);
  });

  it('stays an empty sheet, hidden from assistive technology, without pages', async () => {
    const host = await render({ ...makeForm(), pages: [] });

    expect(types(host)).toEqual([]);
    expect(host.querySelector('.paper')).not.toBeNull();
    expect(host.getAttribute('aria-hidden')).toBe('true');
  });
});
