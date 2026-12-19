import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { FormControl, FormGroup } from '@angular/forms';
import {
  choiceValueFromLabels,
  defaultAnswer,
  evalExpression,
  templateValues,
  validateElementValue,
  type ValidationFailure,
} from '@shared/engine';
import { dict, isChoice, isQuestion } from '@shared/helper';
import { childrenOf, walkElements } from '@shared/model/form-tree';
import {
  type ElementDefinition,
  type FormDefinition,
  type QuestionDefinition,
} from '@shared/model/form.model';
import type { SubmissionCreate } from '@shared/model/submission.model';
import type { FieldValue, ValuesMap } from '@shared/model/values.model';
import { debounceTime } from 'rxjs';
import { collectElementRefs, collectValidationRefs } from '../engine/dependencies';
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
  private defaultsInitDone = false;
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
    const restoreValues: ValuesMap | undefined = initialValues ?? draft ?? undefined;

    this.rebuildControls(form, restoreValues);
    // Drafts hold only edited fields, so restored values stay safe from
    // dynamic defaults; every other field recalculates its default.
    for (const id of Object.keys(restoreValues ?? {})) this.answers.get(id)?.markAsDirty();

    this.changeSub?.unsubscribe();
    this.changeSub = this.answers.valueChanges.subscribe(() => this.onValuesChanged());

    this.draftSub?.unsubscribe();
    this.draftSub = drafts
      ? this.answers.valueChanges.pipe(debounceTime(300)).subscribe(() => this.saveDraft())
      : null;

    // First evaluation pass.
    this.updateInternal(form, this.rawValues());
    this.defaultsInitDone = true;

    if (restoreValues) {
      for (const [id, value] of Object.entries(restoreValues)) {
        this.answers.get(id)?.setValue(value, { emitEvent: false });
      }
    }
    // Each control validated when it was created or restored, before later fields had values.
    this.revalidate('all');
  }

  // ---- draft persistence (temporary localStorage autosave) -------------------

  /** Persist the current answers immediately (normally triggered on changes). */
  saveDraft(): void {
    const form = this.form();
    if (!form || !this.draftsEnabled) return;
    this.draft.save(form, this.editedValues());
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

  private rebuildControls(form: FormDefinition, initialValues?: ValuesMap): void {
    const incoming = new Map<string, FormControl>();
    const values = this.resolveInitialValues(form, initialValues ?? {});
    walkElements(form, (el) => {
      const existing = this.answers.get(el.id);
      if (existing) {
        incoming.set(el.id, existing as FormControl);
        return;
      }
      const initial = values[el.id] ?? null;

      if (isQuestion(el)) {
        const control = new FormControl(initial, (c: { value: FieldValue }) =>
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
   * Starting values for new controls: restored values win, then static
   * defaults, then dynamic defaults. Dynamic defaults can read each other in
   * any form order, so they are re-evaluated until nothing changes (bounded,
   * in case of a reference cycle). Restored values are read as submitted, like
   * `rawValues()`, but a restored answer, even a cleared date or number, keeps its default off.
   */
  private resolveInitialValues(form: FormDefinition, restored: ValuesMap): ValuesMap {
    const submitted = dict<FieldValue>();
    for (const [id, value] of Object.entries(restored)) {
      const el = form.elements[id];
      submitted[id] = el && isQuestion(el) ? submitValue(el, value) : (value ?? null);
    }
    return this.withDefaults(
      form,
      { ...this.rawValues(), ...submitted },
      (id) => !!this.answers.get(id) || Object.hasOwn(restored, id),
    );
  }

  /** `values` with the defaults of its empty fields filled in, except those `keep` names. */
  private withDefaults(
    form: FormDefinition,
    base: ValuesMap,
    keep: (id: string) => boolean,
  ): ValuesMap {
    const values: Record<string, FieldValue> = { ...base };
    const pending: ElementDefinition[] = [];
    walkElements(form, (el) => {
      if (keep(el.id) || (values[el.id] ?? null) !== null) return;
      const dv = 'defaultValue' in el && el.defaultValue;
      if (!dv) return;
      if (dv.kind === 'static') values[el.id] = this.evalDefault(el, values);
      else pending.push(el);
    });

    for (let pass = 0; pass <= pending.length; pass++) {
      const displayValues = templateValues(values, form.elements);
      let changed = false;
      for (const el of pending) {
        const value = this.evalDefault(el, displayValues);
        if (!equal(values[el.id] ?? null, value)) {
          values[el.id] = value;
          changed = true;
        }
      }
      if (!changed) break;
    }
    return values;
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
    const diff: string[] = [];
    for (const id of Object.keys(now)) {
      if (!equal(this.previousValues[id] ?? null, now[id] ?? null)) diff.push(id);
    }
    if (diff.length === 0) return;
    this.updateInternal(form, now, diff);
  }

  private updateInternal(
    form: FormDefinition,
    values: ValuesMap,
    diff: string[] | 'all' = 'all',
    { defaults = this.defaultsInitDone }: { defaults?: boolean } = {},
  ): void {
    const changed = defaults ? this.applyDynamicDefaults(form, values, diff) : [];
    const settled = changed.length > 0 ? this.rawValues() : values;
    this.previousValues = settled;
    const previous = untracked(this.evaluation)?.shownValues ?? dict<FieldValue>();
    const evaluation = this.evaluator.compute(settled);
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

  /**
   * Re-evaluate dynamic defaults that depend on `diff`, unless the user has
   * edited the field (dirty). Touched alone is not enough: blurring a field or
   * a failed submit marks it touched to show errors. A default
   * written here can feed other defaults, so passes repeat with the ids that
   * just changed until nothing changes (bounded, in case of a reference
   * cycle). Returns the ids of all controls that were updated.
   */
  private applyDynamicDefaults(
    form: FormDefinition,
    values: ValuesMap,
    diff: string[] | 'all',
  ): string[] {
    const candidates: ElementDefinition[] = [];
    walkElements(form, (el) => {
      const dv = 'defaultValue' in el && el.defaultValue;
      if (dv && dv.kind !== 'static') candidates.push(el);
    });

    const working = Object.assign(dict<FieldValue>(), values);
    const changed = new Set<string>();
    let dirty: string[] | 'all' = diff;
    for (let pass = 0; pass <= candidates.length && (dirty === 'all' || dirty.length > 0); pass++) {
      const displayValues = templateValues(working, form.elements);
      const dirtyIds = dirty === 'all' ? null : new Set(dirty);
      const next: string[] = [];
      for (const el of candidates) {
        const control = this.answers.get(el.id);
        if (!control || control.dirty) continue;
        if (dirtyIds && !collectElementRefs(el).some((d) => dirtyIds.has(d))) continue;
        const value = this.evalDefault(el, displayValues);
        if (equal(control.getRawValue(), value)) continue;
        control.setValue(value, { emitEvent: false });
        working[el.id] = value;
        changed.add(el.id);
        next.push(el.id);
      }
      dirty = next;
    }
    return [...changed];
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
      values[el.id] = answers[el.id] ?? null;
      visibleAnswerKeys.push(el.id);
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
    const defaults = form
      ? this.withDefaults(form, dict<FieldValue>(), () => false)
      : dict<FieldValue>();
    for (const [id, control] of Object.entries(this.answers.controls)) {
      (control as FormControl).reset(defaults[id] ?? null, { emitEvent: false });
    }
    this.pageIndex.set(0);
    this.expandedGroups.set(new Set());
    this.startedAt.set(Date.now());
    this.clearDraft();
    if (!form) return;
    // The defaults are resolved already: another pass would move ones that read themselves.
    this.updateInternal(form, this.rawValues(), 'all', { defaults: false });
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
   * The default of `el` in its answer format (see `defaultAnswer`): one that does not fit is
   * left empty, so it never shows an error the respondent did not cause.
   */
  private evalDefault(el: ElementDefinition, displayValues: ValuesMap): FieldValue {
    const value = this.rawDefault(el, displayValues);
    return isQuestion(el) ? defaultAnswer(el, value) : value;
  }

  /**
   * Dynamic defaults see choice answers as option labels (option ids are
   * unique per element). Choice targets map the result back to their own ids.
   * A default fills an empty answer, so it reads its own answer as empty:
   * otherwise each evaluation would build on the last one.
   */
  private rawDefault(el: ElementDefinition, values: ValuesMap): FieldValue {
    const dv = 'defaultValue' in el && el.defaultValue;
    if (!dv) return null;
    if (dv.kind === 'static') return dv.value ?? null;
    const displayValues = Object.assign(dict<FieldValue>(), values, { [el.id]: null });
    let value: FieldValue;
    if (dv.kind === 'fromField') {
      value = displayValues[dv.fieldId] ?? null;
      const source = this.form()?.elements[dv.fieldId];
      if (source && (el.type === 'text' || el.type === 'longText')) {
        value = this.asText(source, value);
      }
    } else {
      try {
        value = evalExpression(dv.expression, displayValues) as FieldValue;
      } catch {
        return null;
      }
    }
    return isChoice(el) ? choiceValueFromLabels(el, value) : value;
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

/** Ids whose value differs between `before` and `after`; a missing value counts as empty. */
function changedIds(before: ValuesMap, after: ValuesMap): string[] {
  const ids = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...ids].filter((id) => !equal(before[id] ?? null, after[id] ?? null));
}

/** Controls keep their value object until it changes, so identity settles most checks. */
function equal(a: FieldValue, b: FieldValue): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}
