import {
  afterNextRender,
  Component,
  debounced,
  effect,
  type ElementRef,
  inject,
  Injector,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { form, FormField } from '@angular/forms/signals';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { catchFn } from '@shared/helper';
import { importFormSchema, stripFormOwnership } from '@shared/schemas';
import * as z from 'zod/mini';
import { I18nService } from '../../i18n';
@Component({
  selector: 'fm-form-import-modal',
  templateUrl: './form-import-modal.html',
  styleUrl: './form-import-modal.scss',
  imports: [MatIcon, ReactiveFormsModule, MatButton, MatIconButton, FormField],
})
export class FormImportModal {
  protected readonly i18n = inject(I18nService);
  private readonly injector = inject(Injector);

  protected readonly formSubmit = output<string | null>();

  protected readonly jsonInput = signal('');
  protected readonly form = form(this.jsonInput);

  private readonly debounced = debounced(this.jsonInput, 700);
  private readonly importDialog = viewChild<ElementRef<HTMLDialogElement>>('importDialog');

  readonly errors = linkedSignal(() => {
    const value = this.debounced.value();
    if (!value) {
      return '';
    }

    const { data, error } = catchFn(() => JSON.parse(value));
    if (error) {
      return this.i18n.t('errors.invalidJson');
    }

    const { error: parseError } = catchFn(() => importFormSchema.parse(stripFormOwnership(data)));
    if (parseError && parseError instanceof z.core.$ZodError) {
      const issue = parseError.issues[0];
      if (!Array.isArray(issue.path)) return;
      const path = issue.path as (string | number)[];
      return (
        '\n' +
        path.reduce((prev, curr) => prev + (typeof curr === 'number' ? `[${curr}]` : curr), '') +
        ': ' +
        issue.message
      );
    }

    return undefined;
  });

  constructor() {
    effect(() => {
      const dialog = this.importDialog();
      if (!dialog) return;
      const el = dialog.nativeElement;
      if (!el.open && typeof el.showModal === 'function') el.showModal();
    });
  }

  /** Close when the click lands on the backdrop, not inside the dialog. */
  onDialogClick(event: MouseEvent): void {
    const dialog = this.importDialog();
    if (dialog && event.target === dialog.nativeElement) this.formSubmit.emit(null);
  }

  formatJson(textField: HTMLTextAreaElement) {
    const value = textField.value;
    const { data } = catchFn(() => JSON.parse(value));
    if (!data) return;
    const formatted = JSON.stringify(data, null, 2);
    if (formatted === value) return;

    const start = mapCaret(value, formatted, textField.selectionStart);
    const end = mapCaret(value, formatted, textField.selectionEnd);
    const direction = textField.selectionDirection ?? undefined;
    this.jsonInput.set(formatted);
    // The field writes the new value on render, which moves the caret to the end.
    afterNextRender(() => textField.setSelectionRange(start, end, direction), {
      injector: this.injector,
    });
  }

  /** `input` (unlike `paste`) fires after the pasted text is in the field. */
  onInput(event: Event, textField: HTMLTextAreaElement) {
    if (event instanceof InputEvent && event.inputType === 'insertFromPaste') {
      this.formatJson(textField);
    }
  }

  importText() {
    const raw = (this.jsonInput() ?? '').trim();
    if (this.form().invalid() || raw === '') return;
    this.formSubmit.emit(raw);
    this.jsonInput.set('');
  }
}

/**
 * Maps a caret position in `before` to the same spot in `after`, where both hold the same
 * JSON and differ only in whitespace: the caret stays behind the same non-whitespace character.
 */
function mapCaret(before: string, after: string, caret: number): number {
  const target = before.slice(0, caret).replace(/\s/g, '').length;
  let i = 0;
  for (let seen = 0; seen < target && i < after.length; i++) {
    if (!/\s/.test(after[i])) seen++;
  }
  return i;
}
