import { Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, Router } from '@angular/router';
import type { FormDefinition } from '@shared/model/form.model';
import type { Submission } from '@shared/model/submission.model';
import { isStoredFiles, type StoredFileValue } from '@shared/model/values.model';
import {
  buildColumns,
  downloadBlob,
  EXPORT_CHANNELS,
  formatValueForExport,
  type ExportChannel,
} from '../core/export';
import { ConfirmDialog } from '../core/components';
import { formName, I18nService } from '../core/i18n';
import { Notifier } from '../core/notifier';
import { PendingActions } from '../core/pending-actions';
import { FormsRepository } from '../core/state/forms.repository';

@Component({
  imports: [
    MatButtonModule,
    MatCardModule,
    MatDividerModule,
    MatIconModule,
    MatToolbarModule,
    MatTooltipModule,
    ConfirmDialog,
  ],
  selector: 'fm-results',
  templateUrl: './results.html',
  styleUrl: './results.scss',
})
export class Results extends PendingActions {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly repo = inject(FormsRepository);
  private readonly notifier = inject(Notifier);
  protected readonly i18n = inject(I18nService);

  private readonly formId = signal<string | null>(null);
  protected readonly form = signal<FormDefinition | undefined>(undefined);
  /** The submissions loaded so far, newest first. */
  protected readonly submissions = signal<Submission[]>([]);
  /** How many submissions the form has, loaded or not. */
  protected readonly total = signal(0);
  /** The cursor of the page to load next; undefined once all are loaded. */
  protected readonly next = signal<string | undefined>(undefined);
  protected readonly columns = computed(() =>
    this.form() ? buildColumns(this.form()!, this.i18n) : [],
  );
  protected readonly channels = EXPORT_CHANNELS;
  /** The deletion the confirm dialog asks about. */
  protected readonly confirming = signal<
    { kind: 'one'; submission: Submission } | { kind: 'all' } | null
  >(null);
  protected readonly confirmingDate = computed(() => {
    const pending = this.confirming();
    return pending?.kind === 'one' ? this.formatDate(pending.submission.submittedAt) : '';
  });

  constructor() {
    super();
    const id = this.route.snapshot.paramMap.get('id');
    this.formId.set(id);
    if (id) void this.whilePending(() => this.load(id), 'results.loadFailed');
  }

  private async load(id: string): Promise<void> {
    const [form, page] = await Promise.all([this.repo.getForm(id), this.repo.submissionsPage(id)]);
    this.form.set(form);
    this.submissions.set(page.items);
    this.total.set(page.total);
    this.next.set(page.next);
  }

  /** Appends the next page of submissions. */
  protected async loadMore(): Promise<void> {
    const formId = this.formId();
    const cursor = this.next();
    if (!formId || cursor === undefined) return;
    await this.whilePending(async () => {
      const page = await this.repo.submissionsPage(formId, cursor);
      this.submissions.update((loaded) => [...loaded, ...page.items]);
      this.total.set(page.total);
      this.next.set(page.next);
    }, 'results.loadFailed');
  }

  back(): void {
    void this.router.navigate(['/']);
  }

  run(): void {
    if (this.formId()) void this.router.navigate(['/runner', this.formId()!]);
  }

  valueFor(sub: Submission, fieldId: string): string {
    return this.cell(sub, fieldId)?.text || '—';
  }

  /** The uploaded files of a cell; empty for every other answer. */
  protected filesOf(sub: Submission, fieldId: string): StoredFileValue[] {
    const value = sub.values[fieldId];
    return isStoredFiles(value) ? value : [];
  }

  /**
   * Loads an uploaded file and saves it. It is not opened in a tab: respondents choose what it
   * holds, and a page among them would run with the rights of this app.
   */
  protected async downloadFile(sub: Submission, file: StoredFileValue): Promise<void> {
    try {
      downloadBlob(await this.repo.submissionFile(sub.formId, sub.id, file.id), file.name);
    } catch (error) {
      this.notifier.apiError(error, 'results.downloadFailed');
    }
  }

  /** Opens the signature of a cell in a new tab. */
  openValue(sub: Submission, fieldId: string): void {
    const additional = this.cell(sub, fieldId)?.additional as { dataUrl?: string } | undefined;
    if (additional?.dataUrl) window.open(additional.dataUrl, '_blank');
  }

  private cell(sub: Submission, fieldId: string) {
    const form = this.form();
    return form && formatValueForExport(sub.values[fieldId], form.elements[fieldId], this.i18n);
  }

  formatDate(iso: string): string {
    try {
      return new Date(iso).toLocaleString();
    } catch {
      return iso;
    }
  }

  duration(ms: number): string {
    if (!ms) return '';
    const s = Math.round(ms / 1000);
    if (s < 60) return `${s}s`;
    return `${Math.floor(s / 60)}m ${s % 60}s`;
  }

  /** Runs the action the confirm dialog asked about, once it is confirmed. */
  async answerConfirm(ok: boolean): Promise<void> {
    const pending = this.confirming();
    this.confirming.set(null);
    if (!ok || !pending) return;
    if (pending.kind === 'all') await this.clearAll();
    else await this.deleteOne(pending.submission.id);
  }

  async deleteOne(id: string): Promise<void> {
    const formId = this.formId();
    if (!formId) return;
    await this.whilePending(async () => {
      await this.repo.deleteSubmission(formId, id);
      // Only taken out here, so the pages loaded so far stay.
      this.submissions.update((loaded) => loaded.filter((sub) => sub.id !== id));
      this.total.update((total) => total - 1);
      this.notifier.ok('results.submissionDeleted');
    }, 'results.deleteFailed');
    // Submissions that arrived since the page was loaded would otherwise stay hidden.
    if (this.submissions().length === 0 && this.next() === undefined) {
      await this.whilePending(() => this.load(formId), 'results.loadFailed');
    }
  }

  async clearAll(): Promise<void> {
    const formId = this.formId();
    if (!formId) return;
    await this.whilePending(async () => {
      await this.repo.clearSubmissions(formId);
      this.submissions.set([]);
      this.total.set(0);
      this.next.set(undefined);
      this.notifier.ok('results.allCleared');
    }, 'results.deleteFailed');
  }

  /** Exports all submissions the server has now, also those that arrived since the page was loaded. */
  async runChannel(ch: ExportChannel): Promise<void> {
    const form = this.form();
    if (!form || this.total() === 0) return;
    const name = formName(form, this.i18n);
    await this.whilePending(async () => {
      const subs = await this.repo.allSubmissions(form.id);
      const artifact = await ch.build({ ...form, name }, subs, this.i18n);
      if (artifact.kind === 'download') {
        downloadBlob(artifact.blob, artifact.filename);
      } else {
        window.location.assign(artifact.url);
      }
      this.notifier.ok(ch.doneKey ?? 'export.exported');
    }, 'export.failed');
  }
}
