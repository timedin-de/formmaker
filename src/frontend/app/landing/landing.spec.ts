import { TestBed } from '@angular/core/testing';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { provideRouter, Router } from '@angular/router';
import { createElement, createPage } from '@shared/model';
import type { FormWithOwner } from '@shared/model/form.model';
import { addToGroup, initRegistry } from '@test/helper';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FormImportService } from '../core/export/import';
import { I18nService } from '../core/i18n';
import { FormsRepository } from '../core/state/forms.repository';
import { LandingComponent } from './landing';

function makeForm(updatedAt?: string): FormWithOwner {
  const base: FormWithOwner = {
    id: '1',
    name: 'Demo',
    status: 'draft',
    schemaVersion: 2,
    createdAt: updatedAt ?? '2026-01-01T00:00:00.000Z',
    updatedAt: undefined as never,
    pages: [],
    elements: {},
    ownerId: '1',
    owner: {
      id: '1',
      email: 'ada@example.test',
      role: 'editor',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  };
  return updatedAt ? { ...base, updatedAt } : base;
}

describe('LandingComponent.updated', () => {
  let component: LandingComponent;
  let i18n: I18nService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      providers: [
        I18nService,
        provideRouter([]),
        {
          provide: FormsRepository,
          useValue: { init: () => Promise.resolve(), listForms: async () => [] },
        },
        { provide: MatSnackBar, useValue: {} },
        FormImportService,
      ],
    }).compileComponents();

    initRegistry(TestBed);

    const fixture = TestBed.createComponent(LandingComponent);
    component = fixture.componentInstance;
    i18n = TestBed.inject(I18nService);
  });

  it('splits a timestamp into localized date and time', () => {
    const stamp = '2026-01-02T03:04:05.000Z';
    const result = component.updated(makeForm(stamp));

    const expected = new Date(stamp);
    expect(result).toEqual({
      date: expected.toLocaleDateString(),
      time: expected.toLocaleTimeString(),
    });
    expect(result.date).not.toBe(expected.toLocaleTimeString());
  });

  it('falls back to the n/a translation when no updatedAt is set', () => {
    const fallback = i18n.t('landing.updated');
    expect(component.updated(makeForm())).toEqual({ date: fallback, time: fallback });
  });

  it('shows the owner label and initials', () => {
    const form = makeForm();
    expect(component.ownerLabel(form)).toBe('ada@example.test');
    expect(component.ownerInitials(form)).toBe('A');
  });

  it('falls back when the owner is missing', () => {
    const form = makeForm();
    form.owner = null;
    expect(component.ownerLabel(form)).toBe(i18n.t('landing.ownerUnknown'));
    expect(component.ownerInitials(form)).toBe('?');
  });
});

describe('LandingComponent actions', () => {
  const open = vi.fn();
  const listForms = vi.fn();
  const deleteForm = vi.fn();
  const submissionsFor = vi.fn();
  const onImport = vi.fn();
  const importJson = vi.fn();
  const newForm = vi.fn();
  let component: LandingComponent;
  let i18n: I18nService;

  beforeEach(async () => {
    open.mockReset();
    deleteForm.mockReset();
    submissionsFor.mockReset();
    onImport.mockReset();
    importJson.mockReset();
    newForm.mockReset();
    listForms.mockReset();
    listForms.mockResolvedValue([]);
    await TestBed.configureTestingModule({
      providers: [
        I18nService,
        provideRouter([]),
        {
          provide: FormsRepository,
          useValue: {
            init: () => Promise.resolve(),
            listForms,
            deleteForm,
            submissionsFor,
            newForm,
          },
        },
        { provide: MatSnackBar, useValue: { open } },
        { provide: FormImportService, useValue: { onImport, importJson } },
      ],
    })
      .overrideComponent(LandingComponent, { remove: { imports: [MatSnackBarModule] } })
      .compileComponents();

    initRegistry(TestBed);
    component = TestBed.createComponent(LandingComponent).componentInstance;
    i18n = TestBed.inject(I18nService);
    await vi.waitFor(() => expect(listForms).toHaveBeenCalledTimes(1)); // constructor refresh
    listForms.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  it('counts questions across groups, ignoring sections', () => {
    const form = makeForm();
    const page = createPage();
    const page2 = createPage();

    form.pages = [page, page2];

    addToGroup(createElement('text', ''), page, form);
    addToGroup(createElement('section', ''), page, form);

    const group = createElement('group', '');
    addToGroup(group, page, form);

    addToGroup(createElement('text', ''), page, form);
    addToGroup(createElement('number', ''), page, form);
    addToGroup(createElement('section', ''), page, form);
    addToGroup(createElement('text', ''), page2, form);

    expect(component.countQuestions(form)).toBe(4);
  });

  it('shows each form card with its status', async () => {
    const published = { ...makeForm(), id: '2', status: 'published' as const };
    listForms.mockResolvedValue([makeForm(), published]);
    const fixture = TestBed.createComponent(LandingComponent);
    await vi.waitFor(() => expect(fixture.componentInstance.forms()).toHaveLength(2));
    await fixture.whenStable();

    const chips = [...(fixture.nativeElement as HTMLElement).querySelectorAll('.status')];
    expect(chips.map((chip) => chip.textContent?.trim())).toEqual([
      i18n.t('builder.status.draft'),
      i18n.t('builder.status.published'),
    ]);
    expect(chips.map((chip) => chip.classList.contains('published'))).toEqual([false, true]);
  });

  it('offers the preview for drafts and the runner only for published forms', async () => {
    const published = { ...makeForm(), id: '2', status: 'published' as const };
    listForms.mockResolvedValue([makeForm(), published]);
    const fixture = TestBed.createComponent(LandingComponent);
    await vi.waitFor(() => expect(fixture.componentInstance.forms()).toHaveLength(2));
    await fixture.whenStable();

    const links = [...(fixture.nativeElement as HTMLElement).querySelectorAll('.card')].map(
      (card) => card.querySelector('.form-action')?.textContent?.trim(),
    );
    expect(links).toEqual([i18n.t('landing.preview'), i18n.t('landing.fill')]);
  });

  it('refresh loads forms from the repository', async () => {
    const forms = [makeForm('2026-01-01T00:00:00.000Z')];
    listForms.mockResolvedValue(forms);
    await component.refresh();
    expect(component.forms()).toEqual(forms);
  });

  it('derives owner initials from separators', () => {
    const form = makeForm();
    form.owner = { ...form.owner!, email: 'grace.m_hopper@example.test' };
    expect(component.ownerInitials(form)).toBe('GM');
    form.owner = { ...form.owner, email: '@example.test' };
    expect(component.ownerInitials(form)).toBe('?');
  });

  it('exports a slugified JSON file', () => {
    const form = makeForm();
    form.name = '  My Form! v2  ';
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      expect(this.download).toBe('my-form-v2.json');
    });
    component.exportJson(form);
    expect(click).toHaveBeenCalledTimes(1);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
  });

  it('copies the share link and confirms', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await component.copyShareLink({ ...makeForm(), status: 'published' });
    expect(writeText).toHaveBeenCalledWith(`${location.origin}/runner/1`);
    expect(open.mock.calls[0][0]).toBe(i18n.t('landing.linkCopied'));
  });

  it('copies the share link of a draft with a warning that nobody can open it yet', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await component.copyShareLink(makeForm());
    expect(writeText).toHaveBeenCalledWith(`${location.origin}/runner/1`);
    expect(open.mock.calls[0][0]).toBe(i18n.t('landing.linkCopiedDraft'));
  });

  it('shows the link when the clipboard is unavailable', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
      configurable: true,
    });
    await component.copyShareLink(makeForm());
    expect(open.mock.calls[0][0]).toBe(`${location.origin}/runner/1`);
  });

  it('refreshes only after a successful file import', async () => {
    onImport.mockResolvedValueOnce(undefined);
    await component.onImport(new Event('change'));
    expect(listForms).not.toHaveBeenCalled();

    onImport.mockResolvedValueOnce(makeForm());
    await component.onImport(new Event('change'));
    expect(listForms).toHaveBeenCalledTimes(1);
  });

  it('creates one blank form per click and opens it in the builder', async () => {
    let created!: (form: FormWithOwner) => void;
    newForm.mockReturnValue(new Promise((resolve) => (created = resolve)));
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    const first = component.createForm();
    // A second click while the first form is still being created.
    await component.createForm();
    created({ ...makeForm(), id: 'new-1' });
    await first;

    expect(newForm.mock.calls).toEqual([[i18n.t('builder.pageN', { n: 1 })]]);
    expect(navigate.mock.calls).toEqual([[['/builder'], { queryParams: { id: 'new-1' } }]]);
    expect(component['creating']()).toBe(false);
  });

  it('reports a form that could not be created and stays on the list', async () => {
    newForm.mockRejectedValue(new Error('offline'));
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');

    await component.createForm();

    expect(navigate).not.toHaveBeenCalled();
    expect(open.mock.calls[0][0]).toBe(i18n.t('landing.createFailed'));
    expect(component['creating']()).toBe(false);
  });

  it('importText closes the modal on cancel', async () => {
    component['showTextModal'].set(true);
    await component.importText(null);
    expect(component['showTextModal']()).toBe(false);
    expect(importJson).not.toHaveBeenCalled();
  });

  it('importText keeps the modal open when the import fails', async () => {
    component['showTextModal'].set(true);
    importJson.mockResolvedValue(undefined);
    await component.importText('{}');
    expect(component['showTextModal']()).toBe(true);
    expect(open).not.toHaveBeenCalled();
  });

  it('importText closes, refreshes and notifies on success', async () => {
    component['showTextModal'].set(true);
    importJson.mockResolvedValue(makeForm());
    await component.importText('{}');
    expect(component['showTextModal']()).toBe(false);
    expect(listForms).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0][0]).toBe(i18n.t('landing.imported', { name: 'Demo' }));
  });

  it('remove asks first, naming the submissions that go with the form', async () => {
    submissionsFor.mockResolvedValue([{}, {}, {}]);
    await component.remove(makeForm());
    expect(submissionsFor).toHaveBeenCalledWith('1', { fresh: true });
    expect(deleteForm).not.toHaveBeenCalled();
    expect(component['pendingDelete']()).toMatchObject({
      message: i18n.t('landing.deleteText', { name: 'Demo', n: 3 }),
      word: i18n.t('confirm.word'),
    });
  });

  it('remove needs no typed word for a form without submissions', async () => {
    submissionsFor.mockResolvedValue([]);
    await component.remove(makeForm());
    expect(component['pendingDelete']()?.word).toBeUndefined();
  });

  it('remove still asks, with the typed word, when the submissions cannot be counted', async () => {
    submissionsFor.mockRejectedValue(new Error('offline'));
    await component.remove(makeForm());
    expect(component['pendingDelete']()).toMatchObject({
      message: i18n.t('landing.deleteTextUnknown', { name: 'Demo' }),
      word: i18n.t('confirm.word'),
    });
  });

  it('remove ignores further delete clicks while it is still counting', async () => {
    let resolveCount: (list: unknown[]) => void = () => undefined;
    submissionsFor.mockReturnValueOnce(new Promise((resolve) => (resolveCount = resolve)));
    const first = component.remove(makeForm());
    expect(component['countingForDelete']()).toBe(true);
    await component.remove({ ...makeForm(), id: '2' });
    expect(submissionsFor).toHaveBeenCalledTimes(1);
    resolveCount([]);
    await first;
    expect(component['countingForDelete']()).toBe(false);
    expect(component['pendingDelete']()?.form.id).toBe('1');
  });

  it('a canceled delete keeps the form', async () => {
    submissionsFor.mockResolvedValue([]);
    await component.remove(makeForm());
    await component.confirmRemove(false);
    expect(component['pendingDelete']()).toBeNull();
    expect(deleteForm).not.toHaveBeenCalled();
    expect(listForms).not.toHaveBeenCalled();
  });

  it('a confirmed delete deletes then refreshes', async () => {
    submissionsFor.mockResolvedValue([]);
    await component.remove(makeForm());
    await component.confirmRemove(true);
    expect(component['pendingDelete']()).toBeNull();
    expect(deleteForm).toHaveBeenCalledWith('1');
    expect(listForms).toHaveBeenCalledTimes(1);
  });

  it('opens the menu on hover and closes it shortly after leaving', () => {
    vi.useFakeTimers();
    const trigger = { openMenu: vi.fn(), closeMenu: vi.fn() };
    component.mouseEnter(trigger);
    expect(trigger.openMenu).toHaveBeenCalled();

    component.mouseLeave(trigger);
    component.mouseEnter(trigger); // cancels the pending close
    vi.advanceTimersByTime(100);
    expect(trigger.closeMenu).not.toHaveBeenCalled();

    component.mouseLeave(trigger);
    vi.advanceTimersByTime(100);
    expect(trigger.closeMenu).toHaveBeenCalledTimes(1);
  });
});
