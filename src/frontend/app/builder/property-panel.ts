import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule, type MatCheckboxChange } from '@angular/material/checkbox';
import type { ErrorStateMatcher } from '@angular/material/core';
import { MatDividerModule } from '@angular/material/divider';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { has, isChoice } from '@shared/helper';
import { canCopyDefault, type ElementPatch } from '@shared/model/form-ops';
import type {
  ChoiceElement,
  ChoiceOption,
  DefaultValueDef,
  ElementDefinition,
  QuestionDefinition,
  ScaleElement,
  TimeElement,
} from '@shared/model/form.model';
import {
  DEFAULT_TIME_INTERVAL,
  MAX_SCALE_STEPS,
  scaleStepCount,
  TIME_INTERVAL_UNITS,
  timeUnitKey,
} from '@shared/model/form.model';
import { emptyConditionGroup } from '@shared/model/conditions.model';
import {
  LONG_TEXT_MAX,
  MAX_TEXT_ROWS,
  SCALE_LABEL_MAX,
  SHORT_TEXT_MAX,
  UNIT_MAX,
} from '@shared/model/limits';
import { VALIDATION_RULE_TYPES } from '@shared/model/validation.model';
import type { FieldValue } from '@shared/model/values.model';
import { updateElementSchema } from '@shared/schemas';
import { ConfirmDialog } from '../core/components';
import { I18nService } from '../core/i18n';
import { fieldMeta } from '../core/model/field-registry';
import { Notifier } from '../core/notifier';
import { type DesignerStore } from '../core/state/designer.store';
import { ConditionEditor } from './condition-editor';
import { QuestionInputField } from './question-input-field';
import { QuestionSelector } from './question-selector';
import { TextLimit, TooLongError } from './text-limit';
import { ValidationEditor } from './validation-editor';
import { valueKindOf } from './value-kind';

const WIDTHS = Array.from(
  { length: 12 },
  (_, i) => ({ label: `${i + 1}/12`, factor: (i + 1) / 12 }) as const,
);

const INPUT_TYPES = ['text', 'email', 'url', 'phone', 'number'] as const;

type ScaleBounds = Pick<ScaleElement, 'min' | 'max' | 'step'>;

function isValidScale(s: ScaleBounds): boolean {
  const count = scaleStepCount(s);
  return count >= 1 && count <= MAX_SCALE_STEPS;
}

/** Number attributes the PATCH endpoint restricts. */
type LimitedNumber = 'rows' | 'step';

/** Whether the PATCH endpoint accepts `value` (undefined unsets the attribute). */
function isAccepted(field: LimitedNumber, value: number | undefined): boolean {
  return updateElementSchema.shape[field].safeParse(value).success;
}

@Component({
  imports: [
    ConfirmDialog,
    FormsModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatDividerModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatTooltipModule,
    MatExpansionModule,
    ConditionEditor,
    QuestionInputField,
    QuestionSelector,
    TextLimit,
    TooLongError,
    ValidationEditor,
  ],
  selector: 'fm-property-panel',
  templateUrl: './property-panel.html',
  styleUrl: './property-panel.scss',
})
export class PropertyPanel {
  readonly store = input.required<DesignerStore>();
  protected readonly i18n = inject(I18nService);
  private readonly notifier = inject(Notifier);

  protected readonly UNIT_MAX = UNIT_MAX;
  protected readonly SCALE_LABEL_MAX = SCALE_LABEL_MAX;
  protected readonly SHORT_TEXT_MAX = SHORT_TEXT_MAX;
  protected readonly LONG_TEXT_MAX = LONG_TEXT_MAX;
  protected readonly WIDTHS = WIDTHS;
  protected readonly INPUT_TYPES = INPUT_TYPES;
  protected readonly VALIDATION_RULE_TYPES = VALIDATION_RULE_TYPES;
  protected readonly TIME_INTERVAL_UNITS = TIME_INTERVAL_UNITS;
  protected readonly timeUnitKey = timeUnitKey;
  protected readonly has = has;
  protected readonly isChoice = isChoice;

  protected readonly el = computed(() => this.store().selectedElement());
  protected readonly meta = computed(() =>
    this.el() ? fieldMeta(this.el()!.type) : fieldMeta('text'),
  );
  protected readonly emptyGroup = emptyConditionGroup();
  protected readonly form = computed(() => this.store().form());

  private sel(): ElementDefinition {
    const el = this.el();
    if (!el) throw new Error('No selected element');
    return el;
  }

  patch(patch: ElementPatch): void {
    this.store().updateElement(this.sel().id, patch);
  }

  /** The question whose move to readonly waits for the confirm dialog. */
  protected readonly pendingReadonly = signal<{
    elementId: string;
    formId: string;
    source?: MatCheckboxChange['source'];
  } | null>(null);
  protected readonly savingReadonly = signal(false);

  /**
   * Turning readonly on hides the required toggle and the validation editor and
   * permanently deletes the question's validation rules. If there is nothing to delete
   * (not required, no rules) it sets readonly directly; otherwise it asks first and
   * makes the captured question readonly in one atomic server call (see `makeReadonly`).
   */
  setReadonly(readonly: boolean, source?: MatCheckboxChange['source']): void {
    const el = this.sel();
    if (!readonly) {
      this.patch({ readonly: false });
      return;
    }
    const required = has(el, 'required') && el.required === true;
    const ruleCount =
      has(el, 'validations') && Array.isArray(el.validations) ? el.validations.length : 0;
    if (!required && ruleCount === 0) {
      this.patch({ readonly: true });
      return;
    }
    this.pendingReadonly.set({ elementId: el.id, formId: this.store().form().id, source });
  }

  /** Runs the readonly transition the confirm dialog asked about. */
  protected async confirmReadonly(ok: boolean): Promise<void> {
    const pending = this.pendingReadonly();
    this.pendingReadonly.set(null);
    if (!pending) return;
    if (!ok) {
      this.restoreCheckbox(pending.elementId, pending.formId, pending.source);
      return;
    }
    if (this.savingReadonly()) return;
    this.savingReadonly.set(true);
    try {
      await this.store().makeReadonly(pending.elementId);
    } catch (error) {
      this.restoreCheckbox(pending.elementId, pending.formId, pending.source);
      if (this.store().form().id === pending.formId) {
        this.notifier.apiError(error, 'panel.patchElementFailed');
      }
    } finally {
      this.savingReadonly.set(false);
    }
  }

  /** Unchecks the checkbox when the same question in the same form is still shown. */
  private restoreCheckbox(
    elementId: string,
    formId: string,
    source?: MatCheckboxChange['source'],
  ): void {
    if (!source) return;
    if (this.store().form().id === formId && this.el()?.id === elementId) source.checked = false;
  }

  str(value: unknown): string {
    if (value === null || value === undefined) return '';
    return String(value);
  }

  numOrUndef(raw: string): number | undefined {
    const s = String(raw).trim();
    if (s === '') return undefined;
    const n = Number(s);
    return Number.isNaN(n) ? undefined : n;
  }

  protected readonly MAX_TEXT_ROWS = MAX_TEXT_ROWS;
  protected readonly rowsErrorMatcher = this.numberErrorMatcher('rows');
  protected readonly stepErrorMatcher = this.numberErrorMatcher('step');

  private numberErrorMatcher(field: LimitedNumber): ErrorStateMatcher {
    return { isErrorState: (control) => !isAccepted(field, this.numOrUndef(control?.value)) };
  }

  /** Saves the number only while the server would accept it, so not the "0" of a typed "0.5". */
  patchNumber(field: LimitedNumber, raw: string): void {
    const value = this.numOrUndef(raw);
    if (isAccepted(field, value)) this.patch({ [field]: value });
  }

  num(raw: string): number {
    const n = Number(String(raw).trim());
    return Number.isNaN(n) ? 0 : n;
  }

  /**
   * Scale bounds as typed while they give too many or no values. `from` holds the element's
   * bounds the draft started from: once the element changes otherwise, the draft is stale.
   * Selecting another element discards it, since the inputs then show the saved bounds again.
   */
  private readonly scaleDraft = linkedSignal<
    string | undefined,
    (ScaleBounds & { id: string; from: ScaleBounds }) | null
  >({ source: () => this.el()?.id, computation: () => null });
  /** The draft of the selected scale, unless the element changed since it was started. */
  private readonly activeScaleDraft = computed(() => {
    const el = this.el();
    const draft = this.scaleDraft();
    if (el?.type !== 'scale' || draft?.id !== el.id) return null;
    const { from } = draft;
    return from.min === el.min && from.max === el.max && from.step === el.step ? draft : null;
  });
  /** Whether the typed scale bounds break the rules the server enforces. */
  protected readonly scaleInvalid = computed(() => {
    const draft = this.activeScaleDraft();
    return !!draft && !isValidScale(draft);
  });
  protected readonly MAX_SCALE_STEPS = MAX_SCALE_STEPS;
  /**
   * Marks all three scale inputs invalid (red, `aria-invalid`) from the value count. Native
   * `min` / `max` attributes can't express it: the count also depends on the other two bounds,
   * and the upper limit is exclusive (`max - min < MAX_SCALE_STEPS * step`).
   */
  protected readonly scaleErrorMatcher: ErrorStateMatcher = {
    isErrorState: () => this.scaleInvalid(),
  };

  /** Saves a scale bound only while the scale offers 1 to `MAX_SCALE_STEPS` values. */
  patchScale(field: 'min' | 'max' | 'step', raw: string): void {
    const el = this.sel();
    if (el.type !== 'scale') return;
    const from = { min: el.min, max: el.max, step: el.step };
    const base = this.activeScaleDraft() ?? { id: el.id, from, ...from };
    const next = { ...base, [field]: this.numOrUndef(raw) ?? NaN };
    if (isValidScale(next)) {
      this.scaleDraft.set(null);
      this.patch({ min: next.min, max: next.max, step: next.step });
    } else {
      this.scaleDraft.set(next);
    }
  }

  private choice(): ChoiceElement {
    const el = this.sel();
    if (!isChoice(el)) throw new Error('Not a choice');
    return el;
  }

  patchOption(index: number, patch: Partial<Pick<ChoiceOption, 'label'>>): void {
    const choice = this.choice();
    this.store().patchOption(choice.id, choice.options[index].id, patch);
  }

  async addOption(): Promise<void> {
    const choice = this.choice();
    const label = `${this.i18n.t('panel.option')} ${choice.options.length + 1}`;
    try {
      await this.store().addOption(choice.id, label);
    } catch (error) {
      this.notifier.apiError(error, 'panel.addOptionFailed');
    }
  }

  async removeOption(index: number): Promise<void> {
    const choice = this.choice();
    try {
      await this.store().removeOption(choice.id, choice.options[index].id);
    } catch (error) {
      this.notifier.apiError(error, 'panel.removeOptionFailed');
    }
  }

  async moveOption(index: number, dir: -1 | 1): Promise<void> {
    try {
      await this.store().moveOption(this.choice().id, index, dir);
    } catch (error) {
      this.notifier.apiError(error, 'panel.moveOptionFailed');
    }
  }

  // ---- default value ----------------------------------------------------------

  setWidth(value: number): void {
    this.patch({ width: value });
  }

  setDefaultKind(kind: string): void {
    const make = (): DefaultValueDef | null => {
      switch (kind) {
        case 'static':
          return { kind: 'static', value: null };
        case 'expression':
          return { kind: 'expression', expression: '' };
        case 'fromField':
          return { kind: 'fromField', fieldId: '' };
        default:
          return null;
      }
    };
    this.patch({ defaultValue: make() });
  }

  staticValue(el: ElementDefinition): unknown {
    const q = el as QuestionDefinition;
    return q.defaultValue?.kind === 'static' ? q.defaultValue.value : null;
  }

  /**
   * Files and signatures have no literal value, so "Static" is only offered there to keep a
   * default that is already stored visible.
   */
  staticSettable(el: ElementDefinition): boolean {
    const q = el as QuestionDefinition;
    return valueKindOf(el) !== 'unsupported' || q.defaultValue?.kind === 'static';
  }

  /** The value comes typed from the question's own control (option ids, numbers, dates, …). */
  setStatic(value: FieldValue): void {
    this.patch({ defaultValue: { kind: 'static', value } });
  }

  exprText(el: ElementDefinition): string {
    const q = el as QuestionDefinition;
    return q.defaultValue?.kind === 'expression' ? q.defaultValue.expression : '';
  }

  setExpr(expression: string): void {
    this.patch({ defaultValue: { kind: 'expression', expression } });
  }

  fieldRef(el: ElementDefinition): string {
    const q = el as QuestionDefinition;
    return q.defaultValue?.kind === 'fromField' ? q.defaultValue.fieldId : '';
  }

  /** A group copying from another group pairs up their children too (see `patchElement`). */
  setFromField(field: ElementDefinition): void {
    this.patch({ defaultValue: { kind: 'fromField', fieldId: field.id } });
  }

  // ---- visibility -------------------------------------------------------------

  hasGroup(el: ElementDefinition): boolean {
    return (
      !!el.enabledWhen && (!!el.enabledWhen.conditions.length || !!el.enabledWhen.groups.length)
    );
  }

  clearGroup(): void {
    this.patch({ enabledWhen: undefined });
  }
  /** "From field" lists only questions (or groups) whose answers fit this one unchanged. */
  canCopyFrom = (source: ElementDefinition): boolean => {
    const target = this.el();
    return !!target && canCopyDefault(this.form(), target, source);
  };

  // ---- time interval ---------------------------------------------------------

  isTimeElement(el: ElementDefinition): el is TimeElement {
    return has(el, 'timeInterval');
  }

  patchTimeInterval(patch: Partial<TimeElement['timeInterval']>): void {
    const el = this.el();
    if (!el || !this.isTimeElement(el)) return;
    this.patch({ timeInterval: { ...el.timeInterval, ...patch } });
  }

  /** Interval values are whole units ≥ 1 — anything else falls back to the default. */
  intervalValue(raw: string): number {
    const n = Number(String(raw).trim());
    return Number.isFinite(n) && n >= 1 ? Math.floor(n) : DEFAULT_TIME_INTERVAL.value;
  }
}
