import { TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { provideRouter, Router } from '@angular/router';
import { createElement, createPage } from '@shared/model/form-factory';
import { newForm } from '@test/helper';
import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { DesignerStore } from '../core/state/designer.store';
import { FormsRepository } from '../core/state/forms.repository';
import { BuilderCanvas } from './canvas';
import { PropertiesModal } from './properties-modal';

describe('BuilderCanvas referenced question', () => {
  let store: DesignerStore;
  let navigate: MockInstance<Router['navigate']>;
  const onFirst = createElement('text', 'First question');
  const onSecond = createElement('text', 'Second question');
  const first = { ...createPage('One'), children: [onFirst.id] };
  const second = { ...createPage('Two'), children: [onSecond.id] };

  beforeEach(async () => {
    TestBed.configureTestingModule({
      imports: [MatIconTestingModule],
      providers: [
        provideRouter([]),
        DesignerStore,
        PropertiesModal,
        { provide: FormsRepository, useValue: {} },
      ],
    });
    store = TestBed.inject(DesignerStore);
    store.load({
      ...newForm(),
      pages: [first, second],
      elements: { [onFirst.id]: onFirst, [onSecond.id]: onSecond },
    });
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(BuilderCanvas);
    fixture.componentRef.setInput('store', store);
    await fixture.whenStable();
  });

  const shownPages = () => navigate.mock.calls.map((call) => call[1]?.queryParams?.['page']);

  it('switches to the page of a question referenced on another page, and back once it clears', () => {
    store.referencedId.set(onSecond.id);
    TestBed.tick();
    expect(shownPages()).toEqual([second.id]);
    store.selectPage(second.id); // what the builder does once `?page=` changed

    store.referencedId.set(null);
    TestBed.tick();
    expect(shownPages()).toEqual([second.id, first.id]);
  });

  it('does not go back once the reference clears on the page it started on', () => {
    store.referencedId.set(onSecond.id);
    TestBed.tick();
    store.selectPage(second.id);
    store.referencedId.set(onFirst.id);
    TestBed.tick();
    store.selectPage(first.id);

    store.referencedId.set(null);
    TestBed.tick();
    expect(shownPages()).toEqual([second.id, first.id]);
  });

  it('stays on the page when the question is on it, or the reference clears', () => {
    store.referencedId.set(onFirst.id);
    TestBed.tick();
    store.referencedId.set(null);
    TestBed.tick();
    expect(navigate).not.toHaveBeenCalled();
  });
});
