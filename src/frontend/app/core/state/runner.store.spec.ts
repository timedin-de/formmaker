import { TestBed } from '@angular/core/testing';
import { evaluateVisibility } from '@shared/engine';
import { createElement, createPage } from '@shared/model/form-factory';
import type { ChoiceElement, FormDefinition, TimeElement } from '@shared/model/form.model';
import { addToGroup, getElements, newForm, when } from '@test/helper/forms';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nService } from '../i18n/translation.service';
import { RunnerStore } from './runner.store';

/** A fresh store, as each runner page gets its own. */
function createStore(): RunnerStore {
  return TestBed.runInInjectionContext(() => new RunnerStore());
}

function draftForm(): FormDefinition {
  const form = newForm('Draft Demo');
  const page = createPage('Details');
  const name = createElement('text', 'Full name');
  const age = createElement('number', 'Age');
  addToGroup([name, age], page, form);
  form.pages = [page];
  return form;
}

describe('RunnerStore draft persistence', () => {
  let store: RunnerStore;

  beforeEach(() => {
    localStorage.clear();
    store = createStore();
  });

  it('does not flag a restored draft when none exists', () => {
    const form = draftForm();
    store.init(form);
    expect(store.restoredDraft()).toBe(false);
  });

  it('autosaves values and restores them on a fresh init', () => {
    const form = draftForm();
    store.init(form);
    const [nameEl, ageEl] = getElements(form.pages[0], form);

    store.setAnswer(nameEl.id, 'Ada');
    store.setAnswer(ageEl.id, 36);
    store.saveDraft();

    const reloaded = createStore();
    reloaded.init(form);
    expect(reloaded.restoredDraft()).toBe(true);
    const restored = reloaded.answers.get(nameEl.id);
    const restoredAge = reloaded.answers.get(ageEl.id);
    expect(restored?.value).toBe('Ada');
    expect(restoredAge?.value).toBe(36);
  });

  it('neither restores nor saves drafts with drafts: false (preview)', () => {
    const form = draftForm();
    const [nameEl] = getElements(form.pages[0], form);
    const key = `formmaker.draft.${form.id}`;
    const stored = JSON.stringify({ savedAt: Date.now(), values: { [nameEl.id]: 'Ada' } });
    localStorage.setItem(key, stored);

    store.init(form, undefined, { drafts: false });
    expect(store.restoredDraft()).toBe(false);
    expect(store.answers.get(nameEl.id)?.value).not.toBe('Ada');

    store.setAnswer(nameEl.id, 'Grace');
    store.saveDraft();
    store.submit();
    expect(localStorage.getItem(key)).toBe(stored);
  });

  it('restores a draft saved with the former form version', () => {
    const form = draftForm();
    const [nameEl] = getElements(form.pages[0], form);
    localStorage.setItem(
      `formmaker.draft.${form.id}`,
      JSON.stringify({ savedAt: Date.now(), formVersion: 1, values: { [nameEl.id]: 'Ada' } }),
    );

    store.init(form);
    expect(store.restoredDraft()).toBe(true);
    expect(store.answers.get(nameEl.id)?.value).toBe('Ada');
  });

  it('clears the draft on submit', () => {
    const form = draftForm();
    store.init(form);
    const [nameEl, ageEl] = getElements(form.pages[0], form);

    store.setAnswer(nameEl.id, 'Ada');
    store.setAnswer(ageEl.id, 36);
    store.submit();

    expect(localStorage.getItem(`formmaker.draft.${form.id}`)).toBeNull();
  });

  it('clears the draft on reset', () => {
    const form = draftForm();
    store.init(form);
    const [nameEl] = getElements(form.pages[0], form);

    store.setAnswer(nameEl.id, 'Ada');
    store.reset();

    expect(localStorage.getItem(`formmaker.draft.${form.id}`)).toBeNull();
  });

  it('drops the form but keeps its draft on clear', () => {
    const form = draftForm();
    store.init(form);
    const [nameEl] = getElements(form.pages[0], form);
    store.setAnswer(nameEl.id, 'Ada');
    store.saveDraft();
    const saved = localStorage.getItem(`formmaker.draft.${form.id}`);

    store.clear();

    expect(store.form()).toBeNull();
    expect(store.currentPage()).toBeNull();
    expect(localStorage.getItem(`formmaker.draft.${form.id}`)).toBe(saved);
  });

  it('clears the draft of a form named after the runner dropped or switched it', () => {
    const formA = draftForm();
    const formB = draftForm();
    const keyA = `formmaker.draft.${formA.id}`;
    const keyB = `formmaker.draft.${formB.id}`;
    store.init(formA);
    store.setAnswer(getElements(formA.pages[0], formA)[0].id, 'Ada');
    store.saveDraft();

    store.clear();
    store.clearDraft(formA);
    expect(localStorage.getItem(keyA)).toBeNull();

    store.init(formB);
    store.setAnswer(getElements(formB.pages[0], formB)[0].id, 'Grace');
    store.saveDraft();
    store.clearDraft(formA);
    expect(localStorage.getItem(keyB)).not.toBeNull();
  });

  it('keeps edited fields after a reload when a default source changes', () => {
    const form = newForm('Draft Defaults');
    const page = createPage('Details');
    const source = createElement('text', 'Source');
    const edited = createElement('text', 'Edited');
    edited.defaultValue = { kind: 'fromField', fieldId: source.id };
    const following = createElement('text', 'Following');
    following.defaultValue = { kind: 'fromField', fieldId: source.id };
    addToGroup([source, edited, following], page, form);
    form.pages = [page];
    store.init(form);

    store.setAnswer(source.id, 'First');
    const control = store.answers.get(edited.id);
    control?.markAsDirty();
    control?.setValue('Mine');
    store.saveDraft();

    const reloaded = createStore();
    reloaded.init(form);
    reloaded.setAnswer(source.id, 'Second');
    expect(reloaded.answers.get(edited.id)?.value).toBe('Mine');
    expect(reloaded.answers.get(following.id)?.value).toBe('Second');
  });

  it('reads a cleared date from a draft as no answer in defaults', () => {
    const form = newForm('Draft Dates');
    const page = createPage('Details');
    const day = createElement('date', 'Day');
    day.defaultValue = { kind: 'static', value: '2026-12-04' };
    const note = createElement('text', 'Note');
    note.defaultValue = { kind: 'expression', expression: `coalesce(${day.id}, 'none')` };
    addToGroup([day, note], page, form);
    form.pages = [page];
    store.init(form);

    store.setAnswer(day.id, '');
    expect(store.answers.get(note.id)?.value).toBe('none');
    store.saveDraft();

    const reloaded = createStore();
    reloaded.init(form);
    expect(reloaded.answers.get(day.id)?.value ?? '').toBe('');
    expect(reloaded.answers.get(note.id)?.value).toBe('none');
  });

  it('keeps a cleared number from a draft empty instead of reapplying its default', () => {
    const form = newForm('Draft Numbers');
    const page = createPage('Details');
    const count = createElement('number', 'Count');
    count.defaultValue = { kind: 'static', value: 3 };
    const note = createElement('text', 'Note');
    note.defaultValue = { kind: 'expression', expression: `coalesce(${count.id}, 'none')` };
    addToGroup([count, note], page, form);
    form.pages = [page];
    store.init(form);

    store.setAnswer(count.id, null);
    expect(store.answers.get(note.id)?.value).toBe('none');
    store.saveDraft();

    const reloaded = createStore();
    reloaded.init(form);
    expect(reloaded.answers.get(count.id)?.value).toBeNull();
    expect(reloaded.answers.get(note.id)?.value).toBe('none');
  });

  it('does not save unedited fields in the draft', () => {
    const form = draftForm();
    store.init(form);
    const [nameEl, ageEl] = getElements(form.pages[0], form);

    store.setAnswer(nameEl.id, 'Ada');
    store.saveDraft();

    const saved = JSON.parse(localStorage.getItem(`formmaker.draft.${form.id}`) ?? '{}');
    expect(saved.values).toEqual({ [nameEl.id]: 'Ada' });
    expect(saved.values).not.toHaveProperty(ageEl.id);
  });

  it('recomputes a readonly answer instead of restoring it from a draft', () => {
    const form = draftForm();
    const [, ageEl] = getElements(form.pages[0], form);
    const price = createElement('number', 'Price');
    price.readonly = true;
    price.defaultValue = { kind: 'expression', expression: `30 * ${ageEl.id}` };
    addToGroup([price], form.pages[0], form);
    const draft = { savedAt: Date.now(), values: { [ageEl.id]: 2, [price.id]: 10 } };
    localStorage.setItem(`formmaker.draft.${form.id}`, JSON.stringify(draft));

    store.init(form);
    expect(store.answers.get(price.id)?.value).toBe(60);
    store.setAnswer(ageEl.id, 3);
    expect(store.answers.get(price.id)?.value).toBe(90);
    store.saveDraft();
    const saved = JSON.parse(localStorage.getItem(`formmaker.draft.${form.id}`) ?? '{}');
    expect(saved.values).toEqual({ [ageEl.id]: 3 });
  });

  it('ignores corrupted draft data', () => {
    const form = draftForm();
    localStorage.setItem(`formmaker.draft.${form.id}`, 'not json {');

    const reloaded = createStore();
    reloaded.init(form);
    expect(reloaded.restoredDraft()).toBe(false);
  });
});

describe('RunnerStore dynamic defaults', () => {
  function choiceSourceForm() {
    const form = newForm('Defaults');
    const page = createPage('Details');
    const color = createElement('choice', 'Color') as ChoiceElement;
    const echo = createElement('text', 'Echo');
    echo.defaultValue = { kind: 'fromField', fieldId: color.id };
    const copy = createElement('dropdown', 'Copy') as ChoiceElement;
    copy.defaultValue = { kind: 'fromField', fieldId: color.id };
    addToGroup([color, echo, copy], page, form);
    form.pages = [page];
    return { form, color, echo, copy };
  }

  it('leaves a date input the respondent is typing in as it is', () => {
    const form = newForm('Typing');
    const page = createPage('Details');
    const day = createElement('date', 'Day');
    const copy = createElement('text', 'Copy');
    copy.defaultValue = { kind: 'fromField', fieldId: day.id };
    addToGroup([day, copy], page, form);
    form.pages = [page];
    const store = createStore();
    store.init(form);

    store.setAnswer(day.id, '2026-12-20');
    expect(store.answers.get(copy.id)?.value).toBeTruthy();
    // A native date input reads '' while one of its parts is cleared.
    store.setAnswer(day.id, '');
    expect(store.answers.get(day.id)?.value).toBe('');
    expect(store.answers.get(copy.id)?.value).toBeNull();
  });

  it('fills text fields with the option label of a choice source', () => {
    const { form, color, echo } = choiceSourceForm();
    const store = createStore();
    store.init(form);

    store.setAnswer(color.id, color.options[1].id);
    expect(store.answers.get(echo.id)?.value).toBe('Option 2');
  });

  it('maps a choice source to the option with the same label in a choice target', () => {
    const { form, color, copy } = choiceSourceForm();
    const store = createStore();
    store.init(form);

    store.setAnswer(color.id, color.options[1].id);
    const control = store.answers.get(copy.id);
    expect(control?.value).toBe(copy.options[1].id);
    expect(control?.valid).toBe(true);
  });

  it('copies a static choice default into a choice target on init', () => {
    const { form, color, echo, copy } = choiceSourceForm();
    color.defaultValue = { kind: 'static', value: color.options[0].id };
    const store = createStore();
    store.init(form);

    expect(store.answers.get(color.id)?.value).toBe(color.options[0].id);
    expect(store.answers.get(echo.id)?.value).toBe('Option 1');
    expect(store.answers.get(copy.id)?.value).toBe(copy.options[0].id);
  });

  it('shows dates and multiple choices as text in a text target', async () => {
    const form = newForm('As text');
    const page = createPage('Details');
    const day = createElement('date', 'Day');
    const tags = createElement('multiChoice', 'Tags') as ChoiceElement;
    const dayText = createElement('text', 'Day text');
    dayText.defaultValue = { kind: 'fromField', fieldId: day.id };
    const tagText = createElement('longText', 'Tag text');
    tagText.defaultValue = { kind: 'fromField', fieldId: tags.id };
    addToGroup([day, tags, dayText, tagText], page, form);
    form.pages = [page];
    await TestBed.inject(I18nService).setLang('de', false);
    const store = createStore();
    store.init(form);

    store.setAnswer(day.id, '2026-12-04');
    store.setAnswer(tags.id, [tags.options[0].id, tags.options[1].id]);
    expect(store.answers.get(dayText.id)?.value).toBe('4.12.2026');
    expect(store.answers.get(tagText.id)?.value).toBe('Option 1, Option 2');
  });

  it('fits an expression default to the question instead of showing an error', () => {
    const form = newForm('Expressions');
    const page = createPage('Details');
    const today = createElement('date', 'Today');
    today.defaultValue = { kind: 'expression', expression: 'now()' };
    const count = createElement('number', 'Count');
    count.defaultValue = { kind: 'expression', expression: "concat('a', 'b')" };
    addToGroup([today, count], page, form);
    form.pages = [page];
    const store = createStore();
    store.init(form);

    const value = store.answers.get(today.id)?.value;
    expect(value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(store.answers.get(today.id)?.valid).toBe(true);
    expect(store.answers.get(count.id)?.value).toBeNull();
    expect(store.answers.get(count.id)?.valid).toBe(true);
  });

  it('keeps the seconds of a time copied into a text target', async () => {
    const form = newForm('Seconds');
    const page = createPage('Details');
    const time = createElement('time', 'Time') as TimeElement;
    time.timeInterval = { value: 1, multiplier: '1' };
    const timeText = createElement('text', 'Time text');
    timeText.defaultValue = { kind: 'fromField', fieldId: time.id };
    addToGroup([time, timeText], page, form);
    form.pages = [page];
    await TestBed.inject(I18nService).setLang('de', false);
    const store = createStore();
    store.init(form);

    store.setAnswer(time.id, '09:30:15');
    expect(store.answers.get(timeText.id)?.value).toBe('09:30:15');
    store.setAnswer(time.id, '09:30');
    expect(store.answers.get(timeText.id)?.value).toBe('09:30');
  });

  it('shows a yes/no answer translated in a text target', async () => {
    const form = newForm('Yes/no');
    const page = createPage('Details');
    const ok = createElement('boolean', 'OK');
    const okText = createElement('text', 'OK text');
    okText.defaultValue = { kind: 'fromField', fieldId: ok.id };
    addToGroup([ok, okText], page, form);
    form.pages = [page];
    await TestBed.inject(I18nService).setLang('de', false);
    const store = createStore();
    store.init(form);

    store.setAnswer(ok.id, true);
    expect(store.answers.get(okText.id)?.value).toBe('Ja');
    store.setAnswer(ok.id, false);
    expect(store.answers.get(okText.id)?.value).toBe('Nein');
  });

  it('writes a copy into a text target again in the language switched to', async () => {
    // The server computes readonly copies in the language sent, so the shown one must match.
    const form = newForm('Yes/no');
    const page = createPage('Details');
    const ok = createElement('boolean', 'OK');
    const okText = createElement('text', 'OK text');
    okText.defaultValue = { kind: 'fromField', fieldId: ok.id };
    okText.readonly = true;
    addToGroup([ok, okText], page, form);
    form.pages = [page];
    const i18n = TestBed.inject(I18nService);
    await i18n.setLang('en', false);
    const store = createStore();
    store.init(form);
    store.setAnswer(ok.id, true);
    expect(store.answers.get(okText.id)?.value).toBe('Yes');

    await i18n.setLang('de', false);
    TestBed.tick();
    expect(store.answers.get(okText.id)?.value).toBe('Ja');
    expect(store.answers.get(ok.id)?.value).toBe(true);
  });

  it('selects a single choice source as the one option of a multiple choice target', () => {
    const { form, color } = choiceSourceForm();
    const tags = createElement('multiChoice', 'Tags') as ChoiceElement;
    tags.defaultValue = { kind: 'fromField', fieldId: color.id };
    addToGroup([tags], form.pages[0], form);
    const store = createStore();
    store.init(form);

    store.setAnswer(color.id, color.options[1].id);
    const control = store.answers.get(tags.id);
    expect(control?.value).toEqual([tags.options[1].id]);
    expect(control?.valid).toBe(true);
  });

  it('resolves defaults that read fields placed later in the form', () => {
    const { form, color, copy } = choiceSourceForm();
    color.defaultValue = { kind: 'static', value: color.options[1].id };
    form.pages[0].children.reverse();
    const store = createStore();
    store.init(form);

    expect(store.answers.get(copy.id)?.value).toBe(copy.options[1].id);
  });

  it('propagates a change through chained defaults', () => {
    const form = newForm('Chained');
    const page = createPage('Details');
    const source = createElement('choice', 'Source') as ChoiceElement;
    const middle = createElement('dropdown', 'Middle') as ChoiceElement;
    middle.defaultValue = { kind: 'fromField', fieldId: source.id };
    const last = createElement('text', 'Last');
    last.defaultValue = { kind: 'fromField', fieldId: middle.id };
    const dependent = createElement('text', `Picked {{${last.id}}}`);
    dependent.enabledWhen = {
      logic: 'all',
      conditions: [
        { fieldId: last.id, operator: 'eq', operand: { kind: 'literal', value: 'Option 2' } },
      ],
      groups: [],
    };
    addToGroup([source, middle, last, dependent], page, form);
    form.pages = [page];
    const store = createStore();
    store.init(form);
    const dependentRef = () => store.currentPage()?.elements.find((r) => r.id === dependent.id);

    store.setAnswer(source.id, source.options[1].id);
    expect(store.answers.get(middle.id)?.value).toBe(middle.options[1].id);
    expect(store.answers.get(last.id)?.value).toBe('Option 2');
    expect(dependentRef()?.label).toBe('Picked Option 2');
    expect(dependentRef()?.visible).toBe(true);

    store.setAnswer(source.id, source.options[0].id);
    expect(store.answers.get(last.id)?.value).toBe('Option 1');
    expect(dependentRef()?.label).toBe('Picked Option 1');
    expect(dependentRef()?.visible).toBe(false);
    expect(store.submit()?.submission.values[last.id]).toBe('Option 1');
  });

  it('keeps applying defaults to required fields after a failed submit', () => {
    const { form, color, echo } = choiceSourceForm();
    echo.required = true;
    const store = createStore();
    store.init(form);

    expect(store.submit()).toBeNull();
    expect(store.answers.get(echo.id)?.touched).toBe(true);

    store.setAnswer(color.id, color.options[1].id);
    expect(store.answers.get(echo.id)?.value).toBe('Option 2');
  });

  it('stops applying defaults once the user edited the field', () => {
    const { form, color, echo } = choiceSourceForm();
    const store = createStore();
    store.init(form);

    const control = store.answers.get(echo.id);
    control?.markAsDirty();
    control?.setValue('Mine');
    store.setAnswer(color.id, color.options[1].id);
    expect(control?.value).toBe('Mine');
  });

  it('reads the answer of a hidden question as empty, in defaults and piped labels', () => {
    const form = newForm('Hidden source');
    const page = createPage('Details');
    const show = createElement('boolean', 'Show');
    const secret = createElement('text', 'Secret');
    secret.enabledWhen = {
      logic: 'all',
      conditions: [{ fieldId: show.id, operator: 'eq', operand: { kind: 'literal', value: true } }],
      groups: [],
    };
    const copy = createElement('text', `Copy of {{${secret.id}}}`);
    copy.defaultValue = { kind: 'fromField', fieldId: secret.id };
    addToGroup([show, secret, copy], page, form);
    form.pages = [page];
    const store = createStore();
    store.init(form);
    const copyRef = () => store.currentPage()?.elements.find((r) => r.id === copy.id);

    store.setAnswer(show.id, true);
    store.setAnswer(secret.id, 'x');
    expect(store.answers.get(copy.id)?.value).toBe('x');
    expect(copyRef()?.label).toBe('Copy of x');

    store.setAnswer(show.id, false);
    expect(store.answers.get(copy.id)?.value).toBeNull();
    expect(copyRef()?.label).toBe('Copy of ');

    // Shown again, the kept answer counts again.
    store.setAnswer(show.id, true);
    expect(store.answers.get(copy.id)?.value).toBe('x');
  });

  it('keeps restored choice answers as option ids', () => {
    const { form, color, echo, copy } = choiceSourceForm();
    const store = createStore();
    store.init(form, { [color.id]: color.options[0].id });

    expect(store.answers.get(color.id)?.value).toBe(color.options[0].id);
    expect(store.answers.get(echo.id)?.value).toBe('Option 1');
    expect(store.answers.get(copy.id)?.value).toBe(copy.options[0].id);
  });
});

describe('RunnerStore validation', () => {
  it('shows date limits in the language switched to', async () => {
    const form = newForm('Dates');
    const page = createPage('Details');
    const day = createElement('date', 'Day');
    day.validations = [{ id: 'r', rule: 'dateMin', value: '2026-12-10' }];
    addToGroup([day], page, form);
    form.pages = [page];
    const i18n = TestBed.inject(I18nService);
    await i18n.setLang('en', false);
    const store = createStore();
    store.init(form);
    store.setAnswer(day.id, '2026-12-01');
    const detail = () => store.answers.get(day.id)?.errors?.['validation']?.params.detail;
    expect(detail()).toBe('12/10/2026');

    await i18n.setLang('de', false);
    TestBed.tick();
    expect(detail()).toBe('10.12.2026');
  });

  it('revalidates a question when a field its rule reads changes', () => {
    const form = newForm('Confirm');
    const page = createPage('Details');
    const password = createElement('text', 'Password');
    const confirm = createElement('text', 'Confirm');
    confirm.validations = [
      { id: 'r', rule: 'custom', expression: `${confirm.id} == ${password.id}` },
    ];
    addToGroup([password, confirm], page, form);
    form.pages = [page];
    const store = createStore();
    store.init(form, { [password.id]: 'secret', [confirm.id]: 'secret' });
    const errors = () => store.answers.get(confirm.id)?.errors;
    expect(errors()).toBeNull();

    store.setAnswer(password.id, 'other');
    expect(errors()?.['validation']?.ruleId).toBe('r');

    store.setAnswer(password.id, 'secret');
    expect(errors()).toBeNull();
  });

  it('revalidates a rule that reads its own answer when that answer changes', () => {
    const form = newForm('Confirm');
    const page = createPage('Details');
    const password = createElement('text', 'Password');
    const confirm = createElement('text', 'Confirm');
    confirm.validations = [
      { id: 'r', rule: 'custom', expression: `${confirm.id} == ${password.id}` },
    ];
    addToGroup([password, confirm], page, form);
    form.pages = [page];
    const store = createStore();
    store.init(form, { [password.id]: 'secret', [confirm.id]: 'secret' });
    const control = store.answers.get(confirm.id);

    store.setAnswer(confirm.id, 'other');
    expect(control?.errors?.['validation']?.ruleId).toBe('r');
    // Its own edit shows the error on blur, as for any other rule.
    expect(control?.touched).toBe(false);

    store.setAnswer(confirm.id, 'secret');
    expect(control?.errors).toBeNull();
  });

  it('shows the error of an unedited default that another field makes invalid', () => {
    const form = newForm('Confirm');
    const page = createPage('Details');
    const password = createElement('text', 'Password');
    const confirm = createElement('text', 'Confirm');
    confirm.defaultValue = { kind: 'static', value: 'secret' };
    confirm.validations = [
      { id: 'r', rule: 'custom', expression: `${confirm.id} == ${password.id}` },
    ];
    addToGroup([password, confirm], page, form);
    form.pages = [page];
    const store = createStore();
    store.init(form);
    const control = store.answers.get(confirm.id);
    expect(control?.touched).toBe(false);

    store.setAnswer(password.id, 'other');
    expect(control?.touched).toBe(true);
    expect(control?.errors?.['validation']?.ruleId).toBe('r');

    store.setAnswer(password.id, 'secret');
    expect(control?.errors).toBeNull();
  });

  it('leaves an empty required question untouched when a field its rule reads changes', () => {
    const form = newForm('Confirm');
    const page = createPage('Details');
    const password = createElement('text', 'Password');
    const confirm = createElement('text', 'Confirm');
    confirm.required = true;
    confirm.validations = [
      { id: 'r', rule: 'custom', expression: `${confirm.id} == ${password.id}` },
    ];
    addToGroup([password, confirm], page, form);
    form.pages = [page];
    const store = createStore();
    store.init(form);

    store.setAnswer(password.id, 'secret');
    expect(store.answers.get(confirm.id)?.errors?.['validation']?.type).toBe('required');
    expect(store.answers.get(confirm.id)?.touched).toBe(false);
  });

  it('validates against the answers of shown questions only', () => {
    const form = newForm('Hidden');
    const page = createPage('Details');
    const toggle = createElement('text', 'Nickname?');
    const nickname = createElement('text', 'Nickname');
    const note = createElement('text', 'Note');
    nickname.enabledWhen = when(toggle.id, 'yes');
    note.validations = [{ id: 'r', rule: 'custom', expression: `${nickname.id} != "bad"` }];
    addToGroup([toggle, nickname, note], page, form);
    form.pages = [page];
    const store = createStore();
    store.init(form, { [toggle.id]: 'yes', [nickname.id]: 'bad', [note.id]: 'hi' });
    const errors = () => store.answers.get(note.id)?.errors;
    expect(errors()?.['validation']?.ruleId).toBe('r');

    // Hiding the nickname revalidates the note, though no answer it reads changed.
    store.setAnswer(toggle.id, 'no');
    expect(errors()).toBeNull();
    expect(store.submit()).not.toBeNull();

    // The hidden answer is kept, so showing it again brings the error back.
    store.setAnswer(toggle.id, 'yes');
    expect(store.answers.get(nickname.id)?.value).toBe('bad');
    expect(errors()?.['validation']?.ruleId).toBe('r');
  });

  it('validates defaults against fields that get their value after them', () => {
    const form = newForm('Confirm');
    const page = createPage('Details');
    const confirm = createElement('text', 'Confirm');
    const password = createElement('text', 'Password');
    confirm.defaultValue = { kind: 'static', value: 'secret' };
    password.defaultValue = { kind: 'static', value: 'secret' };
    confirm.validations = [{ id: 'r', rule: 'custom', expression: `${password.id} == "secret"` }];
    addToGroup([confirm, password], page, form);
    form.pages = [page];
    const store = createStore();
    store.init(form);
    expect(store.answers.get(confirm.id)?.errors).toBeNull();
  });
});

describe('RunnerStore submission', () => {
  it('includes values of fields nested inside groups', () => {
    const form = newForm('Grouped');
    const page = createPage('Details');
    const name = createElement('text', 'Full name');
    const member1 = createElement('text', 'Member 1');
    const member2 = createElement('text', 'Member 2');
    const group = createElement('group', 'Team');

    addToGroup([member1, member2], group, form);
    addToGroup([name, group as never], page, form);
    form.pages = [page];

    const store = createStore();
    store.init(form);
    store.setAnswer(name.id, 'Ada');
    store.setAnswer(member1.id, 'Sam');
    store.setAnswer(member2.id, 'Jo');

    const result = store.submit();
    expect(result?.submission.values).toMatchObject({
      [name.id]: 'Ada',
      [member1.id]: 'Sam',
      [member2.id]: 'Jo',
    });
    expect(result?.visibleAnswerKeys).toContain(member1.id);
    expect(result?.visibleAnswerKeys).toContain(member2.id);
  });

  it('submits a cleared date or time as no answer, but keeps empty text', () => {
    const form = newForm('Cleared');
    const page = createPage('Details');
    const day = createElement('date', 'Day');
    const time = createElement('time', 'Time');
    const name = createElement('text', 'Name');
    addToGroup([day, time, name], page, form);
    form.pages = [page];

    const store = createStore();
    store.init(form);
    store.setAnswer(day.id, '');
    store.setAnswer(time.id, '');
    store.setAnswer(name.id, '');

    expect(store.submit()?.submission.values).toMatchObject({
      [day.id]: null,
      [time.id]: null,
      [name.id]: '',
    });
  });

  it('decides visibility on a cleared date as the server does', () => {
    const form = newForm('Cleared');
    const page = createPage('Details');
    const day = createElement('date', 'Day');
    const name = createElement('text', 'Name');
    const extra = createElement('text', 'Extra');
    // Both empty: true for '' == '', false for no answer == ''.
    extra.enabledWhen = {
      logic: 'all',
      conditions: [
        { fieldId: day.id, operator: 'eq', operand: { kind: 'field', fieldId: name.id } },
      ],
      groups: [],
    };
    addToGroup([day, name, extra], page, form);
    form.pages = [page];

    const store = createStore();
    store.init(form);
    store.setAnswer(day.id, '');
    store.setAnswer(name.id, '');

    const values = store.submit()?.submission.values ?? {};
    expect(values).not.toHaveProperty(extra.id);
    expect(evaluateVisibility(form, values).hidden.has(extra.id)).toBe(true);
  });

  it('omits display-only elements from the submitted values', () => {
    const form = newForm('Display');
    const page = createPage('Details');
    const name = createElement('text', 'Full name');
    const intro = createElement('textdisplay', 'Intro');
    const section = createElement('section', 'Section');
    const nestedIntro = createElement('textdisplay', 'Nested intro');
    const group = createElement('group', 'Team') as unknown as {
      type: 'group';
      elements: ReturnType<typeof createElement>[];
    };
    group.elements = [nestedIntro];
    addToGroup([intro, section, name, group as never], page, form);
    form.pages = [page];

    const store = createStore();
    store.init(form);
    store.setAnswer(name.id, 'Ada');

    const result = store.submit();
    expect(Object.keys(result?.submission.values ?? {})).toEqual([name.id]);
    expect(result?.visibleAnswerKeys).toEqual([name.id]);
  });

  it('leaves readonly answers out of the submission, as the server computes them', () => {
    const form = newForm('Readonly');
    const page = createPage('Details');
    const name = createElement('text', 'Full name');
    const greeting = createElement('text', 'Greeting');
    greeting.readonly = true;
    greeting.defaultValue = { kind: 'fromField', fieldId: name.id };
    addToGroup([name, greeting], page, form);
    form.pages = [page];

    const store = createStore();
    store.init(form);
    store.setAnswer(name.id, 'Ada');

    expect(store.answers.get(greeting.id)?.value).toBe('Ada');
    expect(store.submit()?.submission.values).toEqual({ [name.id]: 'Ada' });
  });

  it('sends the language and time zone that readonly answers are shown in', () => {
    const form = newForm('Context');
    const page = createPage('Details');
    addToGroup([createElement('text', 'Name')], page, form);
    form.pages = [page];

    const store = createStore();
    store.init(form);

    expect(store.submit()?.submission.clientData).toEqual({
      lang: TestBed.inject(I18nService).lang(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
  });

  it('leaves out a time zone the browser cannot determine', () => {
    const form = newForm('Context');
    form.pages = [createPage('Details')];
    const store = createStore();
    store.init(form);

    const options = Intl.DateTimeFormat().resolvedOptions();
    const spy = vi
      .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockReturnValue({ ...options, timeZone: 'Etc/Unknown' });
    try {
      const clientData = store.submit()?.submission.clientData;
      expect(clientData?.lang).toBeDefined();
      expect(clientData?.timeZone).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
  });

  it('does not require hidden fields', () => {
    const form = newForm('Conditional');
    const page = createPage('Details');
    const trigger = createElement('text', 'Trigger');
    const conditional = createElement('text', 'Conditional');
    conditional.required = true;
    conditional.enabledWhen = {
      logic: 'all',
      conditions: [
        { fieldId: trigger.id, operator: 'eq', operand: { kind: 'literal', value: 'yes' } },
      ],
      groups: [],
    };
    addToGroup([trigger, conditional], page, form);
    form.pages = [page];

    const store = createStore();
    store.init(form);

    expect(store.submit()).not.toBeNull();

    store.setAnswer(trigger.id, 'yes');
    expect(store.submit()).toBeNull();

    store.setAnswer(conditional.id, 'filled');
    expect(store.submit()).not.toBeNull();
  });

  it('does not require fields that were touched while visible but are now hidden', () => {
    const form = newForm('Conditional');
    const page = createPage('Details');
    const trigger = createElement('text', 'Trigger');
    const conditional = createElement('text', 'Conditional');
    conditional.required = true;
    conditional.enabledWhen = {
      logic: 'all',
      conditions: [
        { fieldId: trigger.id, operator: 'eq', operand: { kind: 'literal', value: 'yes' } },
      ],
      groups: [],
    };
    addToGroup([trigger, conditional], page, form);
    form.pages = [page];

    const store = createStore();
    store.init(form);

    store.setAnswer(trigger.id, 'yes');
    store.answers.get(conditional.id)?.markAsTouched();
    expect(store.answers.get(conditional.id)?.touched).toBe(true);
    expect(store.submit()).toBeNull();

    store.setAnswer(trigger.id, '');
    expect(store.submit()).not.toBeNull();
  });

  it('hides conditional fields again after reset', () => {
    const form = newForm('Conditional');
    const page = createPage('Details');
    const trigger = createElement('text', 'Trigger');
    const conditional = createElement('text', 'Conditional');
    conditional.enabledWhen = {
      logic: 'all',
      conditions: [
        { fieldId: trigger.id, operator: 'eq', operand: { kind: 'literal', value: 'yes' } },
      ],
      groups: [],
    };
    addToGroup([trigger, conditional], page, form);
    form.pages = [page];

    const store = createStore();
    store.init(form);
    const isVisible = () =>
      store.currentPage()?.elements.find((r) => r.id === conditional.id)?.visible;

    expect(isVisible()).toBe(false);
    store.setAnswer(trigger.id, 'yes');
    expect(isVisible()).toBe(true);

    store.reset();
    expect(store.answers.get(trigger.id)?.value).toBeNull();
    expect(isVisible()).toBe(false);
  });

  it('restores defaults and the visibility they cause on reset', () => {
    // A shown while B = no, B shown while A = yes: only the defaults show them.
    const form = newForm('Mutual');
    const page = createPage('Details');
    const a = createElement('boolean', 'A');
    const b = createElement('boolean', 'B');
    a.defaultValue = { kind: 'static', value: true };
    b.defaultValue = { kind: 'static', value: false };
    const whenValue = (fieldId: string, value: boolean) => ({
      logic: 'all' as const,
      conditions: [
        { fieldId, operator: 'eq' as const, operand: { kind: 'literal' as const, value } },
      ],
      groups: [],
    });
    a.enabledWhen = whenValue(b.id, false);
    b.enabledWhen = whenValue(a.id, true);
    addToGroup([a, b], page, form);
    form.pages = [page];

    const store = createStore();
    store.init(form);
    const shown = () =>
      store
        .currentPage()
        ?.elements.filter((r) => r.visible)
        .map((r) => r.id);

    expect(shown()).toEqual([a.id, b.id]);
    store.setAnswer(a.id, false);
    expect(shown()).not.toContain(b.id);

    store.reset();
    expect(store.answers.get(a.id)?.value).toBe(true);
    expect(store.answers.get(a.id)?.dirty).toBe(false);
    expect(store.answers.get(b.id)?.value).toBe(false);
    expect(shown()).toEqual([a.id, b.id]);
  });

  it('reads its own answer as empty in a default, on load, change and reset', () => {
    const form = newForm('Counter');
    const page = createPage('Details');
    const a = createElement('number', 'A');
    const b = createElement('number', 'B');
    a.defaultValue = {
      kind: 'expression',
      expression: `coalesce(${a.id}, 0) + coalesce(${b.id}, 0) + 1`,
    };
    addToGroup([a, b], page, form);
    form.pages = [page];

    const store = createStore();
    store.init(form);
    expect(store.answers.get(a.id)?.value).toBe(1);

    store.setAnswer(b.id, 5);
    expect(store.answers.get(a.id)?.value).toBe(6);

    store.reset();
    expect(store.answers.get(a.id)?.value).toBe(1);
  });

  it('enforces required fields nested inside groups', () => {
    const form = newForm('Grouped');
    const page = createPage('Details');
    const member = createElement('text', 'Member');
    member.required = true;
    const group = createElement('group', 'Team');
    group.children.push(member.id);
    form.elements[member.id] = member;
    page.children.push(group.id);
    form.elements[group.id] = group;
    form.pages = [page];

    const store = createStore();
    store.init(form);

    expect(store.submit()).toBeNull();

    store.setAnswer(member.id, 'Sam');
    expect(store.submit()).not.toBeNull();
  });

  it('does not require fields hidden inside groups', () => {
    const form = newForm('Grouped Conditional');
    const page = createPage('Details');
    const trigger = createElement('text', 'Trigger');
    const member = createElement('text', 'Member');
    member.required = true;
    member.enabledWhen = {
      logic: 'all',
      conditions: [
        { fieldId: trigger.id, operator: 'eq', operand: { kind: 'literal', value: 'yes' } },
      ],
      groups: [],
    };
    const group = createElement('group', 'Team');
    addToGroup(member, group, form);
    addToGroup([trigger, group], page, form);
    form.pages = [page];

    const store = createStore();
    store.init(form);

    expect(store.submit()).not.toBeNull();

    store.setAnswer(trigger.id, 'yes');
    expect(store.submit()).toBeNull();

    store.setAnswer(member.id, 'Sam');
    expect(store.submit()).not.toBeNull();
  });

  // #259: page B is shown when A = yes, page C when B = yes.
  describe('chained conditional pages', () => {
    function chainForm() {
      const form = newForm('Chain');
      const pageA = createPage('A');
      const pageB = createPage('B');
      const pageC = createPage('C');
      const a = createElement('text', 'More?');
      const b = createElement('text', 'More?');
      const c = createElement('text', 'Last');
      c.required = true;
      addToGroup(a, pageA, form);
      addToGroup(b, pageB, form);
      addToGroup(c, pageC, form);
      pageB.enabledWhen = when(a.id, 'yes');
      pageC.enabledWhen = when(b.id, 'yes');
      form.pages = [pageA, pageB, pageC];
      return { form, a, b, c, pages: [pageA, pageB, pageC] };
    }

    it('skips the later pages and submits once an earlier answer changes to no', () => {
      const { form, a, b, pages } = chainForm();
      const store = createStore();
      store.init(form);
      store.setAnswer(a.id, 'yes');
      store.next();
      store.setAnswer(b.id, 'yes');
      store.next();
      expect(store.currentPage()?.id).toBe(pages[2].id);

      store.goTo(0);
      store.setAnswer(a.id, 'no');

      expect(store.activePages().map((p) => p.id)).toEqual([pages[0].id]);
      expect(store.isLast()).toBe(true);
      const result = store.submit();
      expect(result?.submission.values).toEqual({ [a.id]: 'no' });
      expect(result?.visibleAnswerKeys).toEqual([a.id]);
    });

    it('brings the pages back with their answers when the answer is yes again', () => {
      const { form, a, b, c, pages } = chainForm();
      const store = createStore();
      store.init(form);
      store.setAnswer(a.id, 'yes');
      store.setAnswer(b.id, 'yes');
      store.setAnswer(c.id, 'done');
      store.setAnswer(a.id, 'no');
      store.setAnswer(a.id, 'yes');

      expect(store.activePages().map((p) => p.id)).toEqual(pages.map((p) => p.id));
      expect(store.submit()?.submission.values).toEqual({
        [a.id]: 'yes',
        [b.id]: 'yes',
        [c.id]: 'done',
      });
    });
  });
});
