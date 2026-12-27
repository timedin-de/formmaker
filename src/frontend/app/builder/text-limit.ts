import { Component, computed, Directive, effect, inject, input, output } from '@angular/core';
import { outputFromObservable } from '@angular/core/rxjs-interop';
import { NgModel } from '@angular/forms';
import { ErrorStateMatcher } from '@angular/material/core';
import { filter } from 'rxjs';
import { I18nService } from '../core/i18n';

/**
 * Keeps text that is longer than the server accepts inside its `matInput`: the field turns
 * invalid and passes nothing on, so a huge paste is neither rendered in the canvas nor sent.
 * Unlike the native `maxlength` it doesn't cut the text without a word. Take the edits from
 * `textChange` or `textCommit`, not from `ngModelChange`, and pair the field with a
 * `<mat-error [fmTooLong]>` that names the limit.
 */
@Directive({
  selector: '[fmTextLimit][ngModel]',
  providers: [{ provide: ErrorStateMatcher, useExisting: TextLimit }],
  host: { '(change)': 'commit()' },
})
export class TextLimit implements ErrorStateMatcher {
  private readonly model = inject(NgModel);

  readonly fmTextLimit = input.required<number>();
  /**
   * Id of what the text belongs to, for a field that is reused for another element or page:
   * text it didn't pass on is dropped then, even if both have the same saved text.
   */
  readonly fmTextOf = input<string>();

  /** The text on every edit, while it keeps the limit. */
  readonly textChange = outputFromObservable<string>(
    this.model.update.pipe(filter(() => !this.isErrorState())),
  );
  /** The text once an edit is finished (native `change`), if it keeps the limit. */
  readonly textCommit = output<string>();

  constructor() {
    effect(() => {
      if (this.fmTextOf() === undefined) return;
      this.model.control.setValue(this.model.model, { emitViewToModelChange: false });
    });
  }

  isErrorState(): boolean {
    return this.text().length > this.fmTextLimit();
  }

  protected commit(): void {
    if (!this.isErrorState()) this.textCommit.emit(this.text());
  }

  private text(): string {
    return (this.model.control.value as string | null | undefined) ?? '';
  }
}

/** The message of a field whose text exceeds its `fmTextLimit`. */
@Component({
  // An attribute, so that `mat-form-field` still takes the element as its `mat-error`.
  // eslint-disable-next-line @angular-eslint/component-selector
  selector: 'mat-error[fmTooLong]',
  template: `{{ i18n.t('panel.tooLong', { max: max() }) }}`,
})
export class TooLongError {
  protected readonly i18n = inject(I18nService);
  readonly fmTooLong = input.required<number>();
  protected readonly max = computed(() => this.fmTooLong().toLocaleString(this.i18n.lang()));
}
