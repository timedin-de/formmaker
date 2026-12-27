import { Component, computed, inject, input } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatOption } from '@angular/material/core';
import { MatError, MatFormField, MatHint, MatLabel } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatInput } from '@angular/material/input';
import { MatSelect, type MatSelectChange } from '@angular/material/select';
import { MatTooltip } from '@angular/material/tooltip';
import { isQuestion } from '@shared/helper';
import {
  type ElementDefinition,
  LONG_TEXT_MAX,
  REPEATABLE_RULES,
  SHORT_TEXT_MAX,
  type ValidationRule,
  type ValidationRuleType,
  ValidationsByQuestionType,
} from '@shared/model';
import { type UpdateValidationRuleRequest } from '@shared/schemas';
import { DesignerStore } from '../core';
import { I18nService } from '../core/i18n';
import { PendingActions } from '../core/pending-actions';
import { QuestionInputField } from './question-input-field';
import { TextLimit, TooLongError } from './text-limit';

@Component({
  templateUrl: './validation-editor.html',
  styleUrl: './validation-editor.scss',
  selector: 'fm-validation-editor',
  imports: [
    FormsModule,
    TextLimit,
    TooLongError,
    MatError,
    MatFormField,
    MatOption,
    MatSelect,
    MatTooltip,
    MatIcon,
    MatLabel,
    MatInput,
    MatButtonModule,
    QuestionInputField,
    MatHint,
  ],
})
export class ValidationEditor extends PendingActions {
  protected readonly i18n = inject(I18nService);
  private readonly store = inject(DesignerStore);
  protected readonly SHORT_TEXT_MAX = SHORT_TEXT_MAX;
  protected readonly LONG_TEXT_MAX = LONG_TEXT_MAX;

  readonly validations = input.required<ValidationRule[]>();
  readonly element = input.required<ElementDefinition>();
  readonly disabled = input(false);

  protected readonly controlsDisabled = computed(() => this.isPending() || this.disabled());

  /** Rules offered for this question type, minus non-repeatable rules it already has. */
  protected readonly validationRuleTypes = computed(() => {
    const element = this.element();
    if (!isQuestion(element)) return [];
    const used = new Set(this.validations().map((r) => r.rule));
    return ValidationsByQuestionType[element.type].filter(
      (r) => REPEATABLE_RULES.includes(r) || !used.has(r),
    );
  });

  /** Creates the picked rule on the server, which assigns its id. */
  async addRule(event: MatSelectChange): Promise<void> {
    const rule = event.value as ValidationRuleType;
    event.source.value = undefined;
    await this.whilePending(
      () => this.store.addValidationRule(this.element().id, { rule }),
      'panel.addRuleFailed',
    );
  }

  /** Deletes the rule on the server, then locally. */
  async removeRule(id: string): Promise<void> {
    await this.whilePending(
      () => this.store.removeValidationRule(this.element().id, id),
      'panel.removeRuleFailed',
    );
  }

  /** Applies the edit locally and sends it to the server; the builder reports a failure. */
  patchRule(id: string, patch: UpdateValidationRuleRequest): void {
    this.store.patchValidationRule(this.element().id, id, patch);
  }

  ruleLabel(rule: ValidationRuleType): string {
    return this.i18n.t(`val.${rule}`);
  }

  ruleInputKind(
    rule: ValidationRuleType,
  ): 'number' | 'text' | 'range' | 'pattern' | 'date' | 'accept' | 'expression' | 'none' {
    switch (rule) {
      case 'minLength':
      case 'maxLength':
      case 'minCount':
      case 'maxCount':
      case 'min':
      case 'max':
      case 'minFiles':
      case 'maxFiles':
      case 'fileSizeMaxMb':
        return 'number';
      case 'between':
        return 'range';
      case 'pattern':
        return 'pattern';
      case 'dateMin':
      case 'dateMax':
        return 'date';
      case 'fileType':
        return 'accept';
      case 'custom':
        return 'expression';
      case 'email':
      case 'url':
      case 'phone':
      case 'integer':
      case 'number':
        return 'none';
      default:
        return 'text';
    }
  }

  /** The built-in message respondents see while the author leaves the field empty. */
  builtInMessage(rule: ValidationRuleType): string {
    return this.i18n.t(`errors.${rule}`, { detail: '…' });
  }

  str(value: unknown): string {
    if (value === null || value === undefined) return '';
    return String(value);
  }
}
