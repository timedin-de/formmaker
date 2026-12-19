import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { FormControl, FormGroup } from '@angular/forms';
import {
  equalValues,
  settleDefaults,
  type SettleOptions,
  validateElementValue,
  type ValidationFailure,
} from '@shared/engine';
import { dict, isQuestion, isReadonlyQuestion } from '@shared/helper';
import { childrenOf, walkElements } from '@shared/model/form-tree';
import {
  type ElementDefinition,
  type FormDefinition,
  type QuestionDefinition,
} from '@shared/model/form.model';
import type { SubmissionCreate } from '@shared/model/submission.model';
import type { FieldValue, ValuesMap } from '@shared/model/values.model';
import { debounceTime } from 'rxjs';
import { collectValidationRefs } from '../engine/dependencies';
import { isDateType, localizeDate } from '../export/columns';
import { I18nService } from '../i18n/translation.service';
import { type FormEvaluation, FormEvaluator } from './form-evaluator';
import { RunnerDraft } from './runner-draft';
import type { ElementViewRef, RunnerPage, SubmissionResult } from './runner.model';

@Injectable()
export class RunnerStore {
  private readonly i18n = inject(I18nService);

  readonly form = signal<FormDefinition | null>(null);
  readonly answers = new FormGroup({});
  readonly pageIndex = signal(0);
  readonly evaluation = signal<FormEvaluation | null>(null);
  readonly restoredDraft = signal(false);

  /** Question to scroll to and focus; cleared by the question list once handled. */
  readonly focusedQuestion = signal<string | undefined>(undefined);
  /** Ids of collapsible groups that are currently expanded. */
  readonly expandedGroups = signal<ReadonlySet<string>>(new Set());

  readonly startedAt = signal(Date.now());

  readonly pages = computed<RunnerPage[]>(() => this.buildPages(this.evaluation()));
  readonly currentPage = computed<RunnerPage | null>(() => this.pages()[this.pageIndex()] ?? null);
  readonly activePages = computed(() => this.pages().filter((p) => p.visible));
  readonly progress = computed(() => {
    const active = this.activePages();
    const idx = active.findIndex((p) => p.id === this.currentPage()?.id);
    return { index: Math.max(0, idx), total: Math.max(1, active.length) };
  });

  readonly canPrev = computed(() => this.pageIndex() > 0);
  readonly isLast = computed(
    () =>
      this.pageIndex() >= this.pages().length - 1 ||
      this.activePages().at(-1)?.id === this.currentPage()?.id,
  );

  private readonly evaluator = new FormEvaluator();
  private readonly draft = new RunnerDraft();
  private draftsEnabled = true;
  private previousValues: ValuesMap = dict<FieldValue>();
  /**
   * Per question, the fields its validation rules read, its own id included: a rule that reads
   * its own answer from the shown values sees the new answer only after the evaluation.
   */
  private validationRefs = new Map<string, ReadonlySet<string>>();
  private changeSub: { unsubscribe: () => void } | null = null;
  private draftSub: { unsubscribe: () => void } | null = null;

  constructor() {
    // Failures hold date limits formatted in the UI language, so a language switch rebuilds them.
    effect(() => {
      this.i18n.lang();
      this.revalidate('all');
    });
  }

  /** With `drafts: false` (the builder preview) answers are neither restored nor autosaved. */
  init(
    form: FormDefinition,
    initialValues?: ValuesMap,
    { drafts = true }: { drafts?: boolean } = {},
  ): void {
    this.form.set(form);
    this.evaluator.setForm(form);
    this.validationRefs = new Map();
    walkElements(form, (el) => {
      const refs = collectValidationRefs(el);
      if (refs.length > 0) this.validationRefs.set(el.id, new Set(refs));
    });
    this.pageIndex.set(0);
    this.expandedGroups.set(new Set());
    this.startedAt.set(Date.now());
    this.draftsEnabled = drafts;

    const draft = drafts ? this.draft.load(form) : null;
    this.restoredDraft.set(!!draft && Object.keys(draft).length > 0);
    // Readonly answers always come from their defaults, never from a draft.
    const restored = editableValues(form, initialValues ?? draft ?? dict<FieldValue>());

    this.rebuildControls(form);
    // Drafts hold only edited fields, so restored values stay safe from
    // dynamic defaults; every other field recalculates its default. Defaults read restored
    // values as submitted, like `rawValues()`, but a restored answer, even a cleared date or
    // number, stays dirty and so keeps its default off.
    for (const id of Object.keys(restored)) this.answers.get(id)?.markAsDirty();
    const submitted = dict<FieldValue>();
    for (const [id, value] of Object.entries(restored)) {
      const el = form.elements[id];
      submitted[id] = el && isQuestion(el) ? submitValue(el, value) : (value ?? null);
    }
    const values = settleDefaults(
      form,
      { ...this.rawValues(), ...submitted },
      this.settleOptions(),
    );
    this.writeValues({ ...values, ...restored });

    this.changeSub?.unsubscribe();
    this.changeSub = this.answers.valueChanges.subscribe(() => this.onValuesChanged());

    this.draftSub?.unsubscribe();
    this.draftSub = drafts
      ? this.answers.valueChanges.pipe(debounceTime(300)).subscribe(() => this.saveDraft())
      : null;

    this.evaluate(this.rawValues(), 'all');
  }

  // ---- draft persistence (temporary localStorage autosave) -------------------

  /** Persist the current answers immediately (normally triggered on changes). */
  saveDraft(): void {
    const form = this.form();
    if (!form || !this.draftsEnabled) return;
    this.draft.save(form, editableValues(form, this.editedValues()));
  }

  /** Values of fields the user edited; unedited ones recalculate their defaults on restore. */
  private editedValues(): ValuesMap {
    const out = dict<FieldValue>();
    for (const [id, control] of Object.entries(this.answers.controls)) {
      const ctrl = control as FormControl;
      if (ctrl.dirty) out[id] = ctrl.getRawValue() ?? null;
    }
    return out;
  }

  /**
   * Deletes the saved draft of `form`, by default the loaded one. A submission that settles after
   * the runner switched forms names the form it was made for.
   */
  clearDraft(form: FormDefinition | null = this.form()): void {
    if (!form || !this.draftsEnabled) return;
    this.draft.clear(form);
  }

  /** Creates empty controls for new elements; those of elements still in the form are kept. */
  private rebuildControls(form: FormDefinition): void {
    const incoming = new Map<string, FormControl>();
    walkElements(form, (el) => {
      const existing = this.answers.get(el.id);
      if (existing) {
        incoming.set(el.id, existing as FormControl);
        return;
      }

      if (isQuestion(el)) {
        const control = new FormControl<FieldValue>(null, (c: { value: FieldValue }) =>
          this.validateControl(el, c.value),
        );
        if (el.readonly) control.disable({ emitEvent: false });
        incoming.set(el.id, control);
      } else {
        // Dummy FormControl
        incoming.set(el.id, new FormControl());
      }
    });

    for (const key of Object.keys(this.answers.controls)) {
      if (!incoming.has(key)) this.answers.removeControl(key);
    }
    for (const [key, control] of incoming) {
      if (!this.answers.get(key)) this.answers.setControl(key, control);
    }
  }

  /**
   * Defaults apply to every field the respondent has not edited (dirty). Touched alone is not
   * enough: blurring a field or a failed submit marks it touched to show errors.
   */
  private settleOptions(changed?: string[]): SettleOptions {
    return {
      locked: (id) => !!this.answers.get(id)?.dirty,
      changed,
      asText: (source, value) => this.asText(source, value),
    };
  }

  /** Writes the values that differ from their control's, without change events. */
  private writeValues(values: ValuesMap): void {
    for (const [id, value] of Object.entries(values)) {
      const control = this.answers.get(id);
      if (control && !equalValues(control.getRawValue() ?? null, value ?? null)) {
        control.setValue(value, { emitEvent: false });
      }
    }
  }

  private validateControl(el: QuestionDefinition, value: FieldValue) {
    // Untracked, so validators run in effects track no signal.
    const values = untracked(this.evaluation)?.shownValues ?? dict<FieldValue>();
    const result = validateElementValue(el, submitValue(el, value), values, this.locale());
    // The failure itself, so the input shows it in the current UI language.
    return result.valid ? null : { validation: result.failures[0] };
  }

  /**
   * The answers as they are submitted, so conditions and rules here see what the server
   * re-checks: a cleared date reads `''` in its control but is sent as no answer.
   */
  rawValues(): ValuesMap {
    const elements = this.form()?.elements;
    const out = dict<FieldValue>();
    for (const [id, control] of Object.entries(this.answers.controls)) {
      const el = elements?.[id];
      const value = (control as FormControl).getRawValue();
      out[id] = el && isQuestion(el) ? submitValue(el, value) : (value ?? null);
    }
    return out;
  }

  /**
   * Recompute derived state (visibility, labels, dynamic defaults). Only
   * defaults that depend on the changed ids are re-evaluated.
   */
  onValuesChanged(): void {
    const form = this.form();
    if (!form) return;
    const now = this.rawValues();
    const diff = changedIds(this.previousValues, now);
    if (diff.length === 0) return;
    const settled = settleDefaults(form, now, this.settleOptions(diff));
    this.writeValues(settled);
    this.evaluate(settled, diff);
  }

  /** Evaluates `values` (settled already) and revalidates what the change affects. */
  private evaluate(values: ValuesMap, diff: string[] | 'all'): void {
    this.previousValues = values;
    const previous = untracked(this.evaluation)?.shownValues ?? dict<FieldValue>();
    const evaluation = this.evaluator.compute(values);
    this.evaluation.set(evaluation);
    // Rules read the shown answers, which also change when a question is shown or hidden.
    this.revalidate(diff === 'all' ? 'all' : changedIds(previous, evaluation.shownValues));
  }

  /**
   * Re-run the validators of the questions whose rules read one of `ids` (or of all
   * questions): a control validates itself only when its own value changes. An answer that a
   * change of another field in `ids` made invalid is marked touched to show its error, even one
   * the respondent never edited, such as a default; a change of its own answer leaves that to
   * the usual blur. Empty answers fail only `required`, which waits as usual.
   */
  private revalidate(ids: string[] | 'all'): void {
    const changed = ids === 'all' ? null : new Set(ids);
    for (const [id, entry] of Object.entries(this.answers.controls)) {
      const control = entry as FormControl;
      let byOther = false;
      if (changed) {
        const read = [...(this.validationRefs.get(id) ?? [])].filter((ref) => changed.has(ref));
        if (read.length === 0) continue;
        byOther = read.some((ref) => ref !== id);
      }
      control.updateValueAndValidity({ onlySelf: true, emitEvent: false });
      const failure: ValidationFailure | undefined = control.errors?.['validation'];
      if (byOther && failure && failure.type !== 'required') {
        control.markAsTouched({ onlySelf: true });
      }
    }
  }

  // ---- navigation ------------------------------------------------------------

  goTo(index: number): void {
    const pages = this.pages();
    const target = pages[index];
    if (!target || !target.visible) return;
    this.pageIndex.set(index);
  }

  /** Advance to the next visible page; validates current one. Returns false when blocked. */
  next(): boolean {
    const pages = this.pages();
    if (!this.validatePage(pages[this.pageIndex()])) return false;
    for (let i = this.pageIndex() + 1; i < pages.length; i++) {
      if (pages[i].visible) {
        this.pageIndex.set(i);
        return true;
      }
    }
    return false;
  }

  prev(): void {
    const pages = this.pages();
    for (let i = this.pageIndex() - 1; i >= 0; i--) {
      if (pages[i].visible) {
        this.pageIndex.set(i);
        return;
      }
    }
  }

  markPageTouched(page: RunnerPage): void {
    for (const ref of page.elements) this.touchRef(ref);
  }

  setGroupExpanded(id: string, expanded: boolean): void {
    this.expandedGroups.update((ids) => {
      const next = new Set(ids);
      if (expanded) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  /** Expand the groups around the first invalid question on the current page and focus it. */
  revealFirstInvalid(): void {
    const pages = this.pages();
    for (let index = 0; index < pages.length; index++) {
      for (const ref of pages[index].elements ?? []) {
        const path = this.findInvalid(ref);
        if (!path) continue;
        this.goTo(index);
        const groupIds = path.slice(0, -1).map((g) => g.id);
        this.expandedGroups.update((ids) => new Set([...ids, ...groupIds]));
        this.focusedQuestion.set(path[path.length - 1].id);
        return;
      }
    }
  }

  /** Path from `ref` down to its first invalid descendant (inclusive), or null. */
  private findInvalid(ref: ElementViewRef): ElementViewRef[] | null {
    if (!ref.visible || ref.control.disabled) return null;
    if (ref.el.type !== 'group') return ref.control.errors ? [ref] : null;
    for (const child of ref.children) {
      const path = this.findInvalid(child);
      if (path) return [ref, ...path];
    }
    return null;
  }

  private validatePage(page: RunnerPage): boolean {
    let valid = true;
    for (const ref of page.elements) {
      if (!this.validateRef(ref)) valid = false;
    }
    return valid;
  }

  /** Mark a visible element (and its visible group children) as touched. */
  private touchRef(ref: ElementViewRef): void {
    if (!ref.visible) return;
    ref.control.markAsTouched({ onlySelf: true });
    for (const child of ref.children) this.touchRef(child);
  }

  /** Validate one element; hidden elements (incl. hidden groups) are skipped. */
  private validateRef(ref: ElementViewRef): boolean {
    if (!ref.visible) return true;
    const control = ref.control;
    if (control.disabled) return true;
    control.markAsTouched({ onlySelf: true });
    control.updateValueAndValidity({ onlySelf: true });
    let valid = !control.errors;
    for (const child of ref.children) {
      if (!this.validateRef(child)) valid = false;
    }
    return valid;
  }

  // ---- submission ------------------------------------------------------------

  canSubmit(): boolean {
    for (const page of this.pages()) {
      if (!page.visible) continue;
      if (!this.validatePage(page)) return false;
    }
    return true;
  }

  submit(): SubmissionResult | null {
    if (!this.canSubmit()) return null;
    const form = this.form();
    const evalResult = this.evaluation();
    if (!form || !evalResult) return null;

    const answers = this.rawValues();
    const values = dict<FieldValue>();
    const visibleAnswerKeys: string[] = [];

    // An element's view is hidden too when its page or a group around it is.
    walkElements(form, (el) => {
      if (!isQuestion(el) || !evalResult.byId.get(el.id)?.visible) return;
      visibleAnswerKeys.push(el.id);
      // The server computes readonly answers itself and rejects them from the client.
      if (el.readonly) return;
      values[el.id] = answers[el.id] ?? null;
    });

    const submission: SubmissionCreate = {
      formId: form.id,
      durationMs: Date.now() - this.startedAt(),
      values,
    };
    return { submission, visibleAnswerKeys };
  }

  /** Start over as a fresh load would: every field back to its default, untouched and pristine. */
  reset(): void {
    const form = this.form();
    for (const control of Object.values(this.answers.controls)) {
      (control as FormControl).reset(null, { emitEvent: false });
    }
    if (form) this.writeValues(settleDefaults(form, this.rawValues(), this.settleOptions()));
    this.pageIndex.set(0);
    this.expandedGroups.set(new Set());
    this.startedAt.set(Date.now());
    this.clearDraft();
    if (form) this.evaluate(this.rawValues(), 'all');
  }

  /**
   * Drops the loaded form when the runner shows no fillable form any more. Its saved draft stays;
   * only the autosave stops.
   */
  clear(): void {
    this.changeSub?.unsubscribe();
    this.changeSub = null;
    this.draftSub?.unsubscribe();
    this.draftSub = null;
    this.form.set(null);
    this.evaluation.set(null);
    this.pageIndex.set(0);
    this.restoredDraft.set(false);
  }

  setAnswer(
    id: string,
    value: FieldValue,
    options: { emitEvent?: boolean; markTouched?: boolean } = {},
  ): void {
    const control = this.answers.get(id);
    if (!control) return;
    control.markAsDirty();
    control.setValue(value, { emitEvent: options.emitEvent ?? true });
    if (options.markTouched) control.markAsTouched({ onlySelf: true });
  }

  // ---- view model ------------------------------------------------------------

  private buildPages(evaluation: FormEvaluation | null): RunnerPage[] {
    const form = this.form();
    if (!evaluation || !form) return [];
    const out: RunnerPage[] = [];
    for (const pv of evaluation.pages) {
      const refs: ElementViewRef[] = [];
      const collect = (el: ElementDefinition): ElementViewRef | undefined => {
        const view = evaluation.byId.get(el.id);
        const control = this.answers.get(el.id) as FormControl;
        if (!view || !control) return undefined;

        if (el.type === 'group') {
          return {
            id: el.id,
            el,
            label: view.label,
            description: el.description ?? '',
            visible: view.visible,
            control,
            children: childrenOf(form, el)
              .map(collect)
              .filter((x) => !!x),
          };
        }
        return {
          id: el.id,
          el,
          label: view.label,
          description: view.description,
          placeholder: view.placeholder,
          visible: view.visible,
          control,
          children: [],
        };
      };

      pv.elements.forEach((v) => {
        const collected = collect(v.element);
        if (collected) refs.push(collected);
      });
      out.push({
        id: pv.page.id,
        title: pv.page.title,
        subtitle: pv.page.subtitle,
        index: out.length,
        visible: pv.visible,
        elements: refs,
      });
    }
    return out;
  }

  /**
   * Locale for values shown in validation messages and copied into text, such as dates. The
   * language code, not `common.locale`: it is a valid tag even if translations failed to load.
   */
  private locale(): string {
    return this.i18n.lang();
  }

  /**
   * A copied answer as a text question shows it: labels joined, yes/no translated, dates in
   * the locale.
   */
  private asText(source: ElementDefinition, value: FieldValue): FieldValue {
    if (Array.isArray(value)) return value.join(', ');
    if (typeof value === 'boolean') return this.i18n.t(value ? 'value.yes' : 'value.no');
    if (typeof value === 'string' && isDateType(source.type)) {
      return localizeDate(value, source.type, this.locale());
    }
    return value;
  }
}

/**
 * A control value as submitted: a cleared date or time input reads `''`, which is no valid
 * answer of its type, so it is sent as no answer.
 */
function submitValue(el: QuestionDefinition, value: unknown): FieldValue {
  if (value === '' && isDateType(el.type)) return null;
  return (value as FieldValue | undefined) ?? null;
}

/** `values` without the answers of readonly questions. */
function editableValues(form: FormDefinition, values: ValuesMap): ValuesMap {
  const out = dict<FieldValue>();
  for (const [id, value] of Object.entries(values)) {
    if (!isReadonlyQuestion(form.elements[id])) out[id] = value;
  }
  return out;
}

/** Ids whose value differs between `before` and `after`; a missing value counts as empty. */
function changedIds(before: ValuesMap, after: ValuesMap): string[] {
  const ids = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...ids].filter((id) => !equalValues(before[id] ?? null, after[id] ?? null));
}
