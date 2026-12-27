import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { dict } from '@shared/helper';
import { type FormDocument, LONG_TEXT_MAX, type TextElement } from '@shared/model';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nService } from '../core/i18n';
import { Notifier } from '../core/notifier';
import { DesignerStore } from '../core/state/designer.store';
import { PropertyPanel } from './property-panel';

describe('PropertyPanel readonly questions', () => {
  let fixture: ComponentFixture<PropertyPanel>;
  let selected: ReturnType<typeof signal<TextElement | null>>;
  let formId: ReturnType<typeof signal<string>>;
  let calls: string[];
  let updateElement: ReturnType<typeof vi.fn>;
  let makeReadonly: ReturnType<typeof vi.fn>;
  let notifier: { ok: ReturnType<typeof vi.fn>; apiError: ReturnType<typeof vi.fn> };

  const question = (extra: Partial<TextElement> = {}): TextElement =>
    ({
      id: 'q1',
      type: 'text',
      label: 'Q',
      description: '',
      width: 1,
      defaultValue: null,
      required: false,
      validations: [],
      readonly: false,
      ...extra,
    }) as TextElement;

  const rule = { id: 'r1', rule: 'minLength' as const, value: 3 };

  function show(el: TextElement): void {
    selected.set(el);
    fixture.detectChanges();
  }

  const checkboxes = (): HTMLInputElement[] => [
    ...fixture.nativeElement.querySelectorAll('mat-checkbox input[type="checkbox"]'),
  ];

  const readonlyInput = (): HTMLInputElement => {
    const boxes = [...fixture.nativeElement.querySelectorAll('mat-checkbox')] as HTMLElement[];
    const box = boxes.find((b) => b.textContent?.includes('panel.readOnly'));
    return box!.querySelector('input[type="checkbox"]')! as HTMLInputElement;
  };

  const requiredInput = (): HTMLInputElement => {
    const boxes = [...fixture.nativeElement.querySelectorAll('mat-checkbox')] as HTMLElement[];
    const box = boxes.find((b) => b.textContent?.includes('panel.required'));
    return box!.querySelector('input[type="checkbox"]')! as HTMLInputElement;
  };

  const dialogButtons = (): HTMLButtonElement[] => [
    ...fixture.nativeElement.querySelectorAll('fm-confirm-dialog button'),
  ];

  const text = (): string => fixture.nativeElement.textContent as string;

  beforeEach(() => {
    selected = signal<TextElement | null>(question());
    formId = signal('f1');
    calls = [];
    updateElement = vi.fn((_id: string, patch: Record<string, unknown>) => {
      calls.push('patch:' + JSON.stringify(patch));
    });
    makeReadonly = vi.fn(async (id: string) => {
      calls.push('readonly:' + id);
    });
    notifier = { ok: vi.fn(), apiError: vi.fn() };
    const store = {
      selectedElement: selected,
      form: () => ({ id: formId(), pages: [], elements: dict() }) as unknown as FormDocument,
      updateElement,
      makeReadonly,
    };
    TestBed.configureTestingModule({
      imports: [MatIconTestingModule],
      providers: [
        { provide: DesignerStore, useValue: store },
        { provide: I18nService, useValue: { t: (key: string) => key, lang: () => 'en' } },
        { provide: Notifier, useValue: notifier },
      ],
    });
    fixture = TestBed.createComponent(PropertyPanel);
    fixture.componentRef.setInput('store', store);
  });

  it('hides the required toggle and the validation editor while readonly', () => {
    show(question({ readonly: true }));
    expect(text()).toContain('panel.readOnly');
    expect(text()).not.toContain('panel.required');
    expect(checkboxes()).toHaveLength(1);
    expect(fixture.nativeElement.querySelector('fm-validation-editor')).toBeNull();
  });

  it('hides them for a legacy readonly question that still carries a rule', () => {
    show(question({ readonly: true, validations: [rule] }));
    expect(text()).not.toContain('panel.required');
    expect(checkboxes()).toHaveLength(1);
    expect(fixture.nativeElement.querySelector('fm-validation-editor')).toBeNull();
  });

  it('shows both for a question that is not readonly', () => {
    show(question({ required: true, validations: [rule] }));
    expect(text()).toContain('panel.required');
    expect(text()).toContain('panel.readOnly');
    expect(checkboxes()).toHaveLength(2);
    expect(fixture.nativeElement.querySelector('fm-validation-editor')).not.toBeNull();
  });

  it('asks before making a question readonly, then clears rules and required in one call', async () => {
    show(question({ required: true, validations: [rule, { ...rule, id: 'r2' }] }));
    readonlyInput().click();
    fixture.detectChanges();

    expect(dialogButtons()).toHaveLength(2);
    expect(text()).toContain('panel.readonlyConfirmText');
    expect(calls).toEqual([]);

    dialogButtons()[1].click();
    await fixture.whenStable();

    expect(calls).toEqual(['readonly:q1']);
    expect(updateElement).not.toHaveBeenCalled();
    expect(makeReadonly).toHaveBeenCalledWith('q1');
  });

  it('disables the required toggle and validation editor while saving readonly', async () => {
    let finish!: () => void;
    makeReadonly.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    show(question({ required: true, validations: [rule] }));
    readonlyInput().click();
    fixture.detectChanges();
    dialogButtons()[1].click();
    fixture.detectChanges();
    // `ngModel` disables its input a microtask later.
    await fixture.whenStable();

    expect(requiredInput().disabled).toBe(true);
    const editor = fixture.nativeElement.querySelector('fm-validation-editor') as HTMLElement;
    expect(editor.querySelector('mat-select')!.getAttribute('aria-disabled')).toBe('true');
    const controls = [...editor.querySelectorAll('input, textarea, button')] as HTMLInputElement[];
    expect(controls.length).toBeGreaterThan(0);
    expect(controls.every((control) => control.disabled)).toBe(true);

    finish();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(requiredInput().disabled).toBe(false);
  });

  it('keeps the question editable when the prompt is cancelled', async () => {
    show(question({ required: true, validations: [rule] }));
    readonlyInput().click();
    fixture.detectChanges();

    dialogButtons()[0].click();
    await fixture.whenStable();

    expect(calls).toEqual([]);
    expect(readonlyInput().checked).toBe(false);
    expect(fixture.nativeElement.querySelector('fm-confirm-dialog')).toBeNull();
  });

  it('sets readonly directly without a prompt when nothing would be cleared', async () => {
    show(question({ required: false, validations: [] }));
    readonlyInput().click();
    await fixture.whenStable();

    expect(calls).toEqual(['patch:{"readonly":true}']);
    expect(makeReadonly).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('fm-confirm-dialog')).toBeNull();
  });

  it('still asks when only required would be cleared', async () => {
    show(question({ required: true }));
    readonlyInput().click();
    fixture.detectChanges();
    dialogButtons()[1].click();
    await fixture.whenStable();

    expect(calls).toEqual(['readonly:q1']);
    expect(updateElement).not.toHaveBeenCalled();
  });

  it('turning readonly off keeps the question editable again without a prompt', async () => {
    show(question({ readonly: true }));
    checkboxes()[0].click();
    await fixture.whenStable();

    expect(calls).toEqual(['patch:{"readonly":false}']);
    expect(fixture.nativeElement.querySelector('fm-confirm-dialog')).toBeNull();
  });

  it('applies the readonly change to the captured question when the selection changed', async () => {
    show(question({ id: 'q1', validations: [rule] }));
    readonlyInput().click();
    fixture.detectChanges();
    selected.set(question({ id: 'q2', label: 'B' }));
    fixture.detectChanges();

    dialogButtons()[1].click();
    await fixture.whenStable();

    expect(calls).toEqual(['readonly:q1']);
    expect(updateElement).not.toHaveBeenCalled();
    expect(selected()?.id).toBe('q2');
  });

  it('does not throw or touch another question when the selection was cleared', async () => {
    show(question({ id: 'q1', validations: [rule] }));
    readonlyInput().click();
    fixture.detectChanges();
    selected.set(null);
    fixture.detectChanges();

    dialogButtons()[1].click();
    await fixture.whenStable();

    expect(calls).toEqual(['readonly:q1']);
    expect(updateElement).not.toHaveBeenCalled();
  });

  it('restores the checkbox and reports when the readonly call fails', async () => {
    makeReadonly.mockRejectedValueOnce(new Error('save failed'));
    show(question({ required: true, validations: [rule] }));
    readonlyInput().click();
    fixture.detectChanges();
    dialogButtons()[1].click();
    await fixture.whenStable();

    expect(notifier.apiError).toHaveBeenCalledWith(expect.any(Error), 'panel.patchElementFailed');
    expect(updateElement).not.toHaveBeenCalled();
    expect(readonlyInput().checked).toBe(false);
  });

  it.each([
    { type: 'longText', field: 'rows', saved: 4, bad: '0', good: '7', error: 'panel.rowsRange' },
    { type: 'number', field: 'step', saved: 1, bad: '0', good: '0.5', error: 'panel.stepPositive' },
  ])(
    'saves only valid $field and restores the saved one on blur',
    async ({ type, field, saved, bad, good, error }) => {
      show(question({ type, [field]: saved } as unknown as Partial<TextElement>));
      await fixture.whenStable();
      const input = fixture.nativeElement.querySelector('input[type="number"]') as HTMLInputElement;
      const enter = (value: string) => {
        input.value = value;
        input.dispatchEvent(new Event('input'));
        fixture.detectChanges();
      };

      enter(bad);
      expect(updateElement).not.toHaveBeenCalled();
      expect(text()).toContain(error);

      input.dispatchEvent(new Event('blur'));
      fixture.detectChanges();
      expect(input.value).toBe(String(saved));
      expect(text()).not.toContain(error);

      enter(good);
      expect(updateElement).toHaveBeenCalledExactlyOnceWith('q1', { [field]: Number(good) });
    },
  );

  // Rule ids stay the same in a duplicated question, and imported option ids may repeat.
  it.each([
    {
      name: 'option label',
      extra: { type: 'choice', options: [{ id: 'o1', label: 'A' }] },
      field: '.opt-editor input',
    },
    { name: 'rule message', extra: { validations: [rule] }, field: '.rule input' },
    {
      name: 'rule pattern',
      extra: { validations: [{ id: 'r1', rule: 'pattern', pattern: 'a' }] },
      field: '.rule mat-form-field:nth-of-type(2) input',
    },
    {
      name: 'allowed file types',
      extra: { type: 'file', validations: [{ id: 'r1', rule: 'fileType', accept: 'a' }] },
      field: '.rule mat-form-field:nth-of-type(2) input',
    },
    {
      name: 'rule expression',
      extra: { validations: [{ id: 'r1', rule: 'custom', expression: 'a' }] },
      field: '.rule textarea',
    },
  ])('drops a too long $name when another question is selected', async ({ extra, field }) => {
    const input = () => fixture.nativeElement.querySelector(field) as HTMLInputElement;
    show(question(extra as unknown as Partial<TextElement>));
    await fixture.whenStable();
    const saved = input().value;

    input().value = 'x'.repeat(LONG_TEXT_MAX + 1);
    input().dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(text()).toContain('panel.tooLong');

    show(question({ ...(extra as unknown as Partial<TextElement>), id: 'q2' }));
    await fixture.whenStable();
    expect(input().value).toBe(saved);
    expect(text()).not.toContain('panel.tooLong');
  });

  it('ignores a readonly failure for a question of another form loaded meanwhile', async () => {
    let fail!: (error: Error) => void;
    makeReadonly.mockImplementationOnce(() => new Promise<void>((_, reject) => (fail = reject)));
    show(question({ required: true, validations: [rule] }));
    readonlyInput().click();
    fixture.detectChanges();
    dialogButtons()[1].click();
    await fixture.whenStable();
    formId.set('f2');
    selected.set(question({ id: 'q9', label: 'Other' }));
    fixture.detectChanges();
    fail(new Error('form changed during creation'));
    await fixture.whenStable();

    expect(notifier.apiError).not.toHaveBeenCalled();
  });
});
