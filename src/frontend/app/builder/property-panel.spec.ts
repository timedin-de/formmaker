import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { dict } from '@shared/helper';
import type { FormDocument, TextElement } from '@shared/model';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nService } from '../core/i18n';
import { Notifier } from '../core/notifier';
import { DesignerStore } from '../core/state/designer.store';
import { PropertyPanel } from './property-panel';

describe('PropertyPanel readonly questions', () => {
  let fixture: ComponentFixture<PropertyPanel>;
  let selected: ReturnType<typeof signal<TextElement>>;
  let calls: string[];
  let updateElement: ReturnType<typeof vi.fn>;
  let removeValidationRule: ReturnType<typeof vi.fn>;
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

  const text = (): string => fixture.nativeElement.textContent as string;

  beforeEach(() => {
    selected = signal(question());
    calls = [];
    updateElement = vi.fn((_id: string, patch: Record<string, unknown>) => {
      calls.push('patch:' + JSON.stringify(patch));
    });
    removeValidationRule = vi.fn(async (_id: string, ruleId: string) => {
      calls.push('remove:' + ruleId);
    });
    notifier = { ok: vi.fn(), apiError: vi.fn() };
    const store = {
      selectedElement: selected,
      form: () => ({ id: 'f1', pages: [], elements: dict() }) as unknown as FormDocument,
      updateElement,
      removeValidationRule,
    };
    TestBed.configureTestingModule({
      imports: [MatIconTestingModule],
      providers: [
        { provide: DesignerStore, useValue: store },
        { provide: I18nService, useValue: { t: (key: string) => key } },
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

  it('turning readonly on deletes the rules first, then clears required in one patch', async () => {
    show(question({ required: true, validations: [rule, { ...rule, id: 'r2' }] }));
    checkboxes()[1].click();
    await fixture.whenStable();
    expect(calls).toEqual(['remove:r1', 'remove:r2', 'patch:{"readonly":true,"required":false}']);
  });

  it('turning readonly on without rules clears required in the same patch', async () => {
    show(question({ required: true }));
    checkboxes()[1].click();
    await fixture.whenStable();
    expect(calls).toEqual(['patch:{"readonly":true,"required":false}']);
  });

  it('turning readonly off keeps the question editable again', async () => {
    show(question({ readonly: true }));
    checkboxes()[0].click();
    await fixture.whenStable();
    expect(calls).toEqual(['patch:{"readonly":false}']);
  });

  it('leaves the question unchanged when a rule cannot be deleted', async () => {
    removeValidationRule.mockRejectedValueOnce(new Error('delete failed'));
    show(question({ required: true, validations: [rule] }));
    checkboxes()[1].click();
    await fixture.whenStable();
    expect(notifier.apiError).toHaveBeenCalledWith(expect.any(Error), 'panel.removeRuleFailed');
    expect(updateElement).not.toHaveBeenCalled();
  });
});
