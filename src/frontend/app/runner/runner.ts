import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatRadioModule } from '@angular/material/radio';
import { MatSelectModule } from '@angular/material/select';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltip } from '@angular/material/tooltip';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { Submission } from '@shared/model/submission.model';
import { first, switchMap, tap } from 'rxjs';
import { ConfirmDialog } from '../core/components';
import { downloadBlob, submissionToPdf, toSlug } from '../core/export';
import { formName, I18nService } from '../core/i18n';
import { MarkdownPipe } from '../core/markdown';
import { Notifier } from '../core/notifier';
import { PendingActions } from '../core/pending-actions';
import { FormsRepository } from '../core/state/forms.repository';
import type { RunnerPage } from '../core/state/runner.model';
import { RunnerStore } from '../core/state/runner.store';
import { QuestionList } from './questionList/question-list';

@Component({
  imports: [
    ConfirmDialog,
    FormsModule,
    ReactiveFormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDividerModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatRadioModule,
    MatSelectModule,
    MatToolbarModule,
    QuestionList,
    MarkdownPipe,
    MatTooltip,
    RouterLink,
  ],
  providers: [RunnerStore],
  selector: 'fm-runner',
  templateUrl: './runner.html',
  styleUrl: './runner.scss',
})
export class Runner extends PendingActions {
  readonly store = inject(RunnerStore);
  private readonly repo = inject(FormsRepository);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly notifier = inject(Notifier);
  protected readonly i18n = inject(I18nService);

  protected readonly Math = Math;
  protected readonly formLoaded = signal(false);
  protected lastSubmission = signal<Submission | null>(null);
  protected readonly submitted = signal(false);
  /** True while the dialog asks whether to clear the answers and start over. */
  protected readonly confirmingReset = signal(false);

  protected pageSignal = computed<RunnerPage | null>(() => this.store.currentPage());

  protected readonly isPreview = this.route.snapshot.data['preview'] === true;
  /**
   * Set when the form at `/runner/:id` is still a draft. Only its managers get a draft at all;
   * it takes no submissions, so they are pointed at the preview instead of filling it in.
   */
  protected readonly unpublishedId = signal<string | null>(null);

  constructor() {
    super();
    this.route.queryParams.pipe(first()).subscribe((q) => {
      if (q['page']) {
        this.store.goTo(q['page']);
      }
    });

    this.route.paramMap
      .pipe(
        takeUntilDestroyed(),
        switchMap(async (params) => {
          const id = params.get('id');
          if (!id) return null;
          try {
            return (await this.repo.getForm(id)) ?? null;
          } catch {
            return null;
          }
        }),
        tap((form) => {
          // The runner stays when the history switches forms: close a start-over dialog opened for the old one.
          this.confirmingReset.set(false);
          this.unpublishedId.set(null);
          if (form?.status === 'draft' && !this.isPreview) {
            // The runner may still hold the form shown before: drop it, so the toolbar shows none of it.
            this.formLoaded.set(false);
            this.store.clear();
            this.unpublishedId.set(form.id);
          } else if (form) {
            this.store.init(form, undefined, { drafts: !this.isPreview });
            this.submitted.set(false);
            this.formLoaded.set(true);
            if (this.store.restoredDraft()) {
              this.notifier.ok('runner.draftRestored');
            }
          } else {
            this.notifier.error('runner.formNotFound');
            void this.router.navigate(['/']);
          }
        }),
      )
      .subscribe();
  }

  /** Leaves the runner: to the landing page, or from the preview back to the builder. */
  back(): void {
    if (this.isPreview)
      return void this.router.navigate(['/builder'], {
        queryParams: { id: this.route.snapshot.paramMap.get('id') },
      });

    void this.router.navigate(['/']);
  }

  next(): void {
    const ok = this.store.next();
    if (!ok) {
      const page = this.store.currentPage();
      if (page) {
        this.store.markPageTouched(page);
        this.store.revealFirstInvalid();
      }
    } else {
      this.syncPageParam();
    }
  }

  prev(): void {
    this.store.prev();
    this.syncPageParam();
  }

  private syncPageParam(): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParamsHandling: 'merge',
      queryParams: { page: this.pageSignal()?.index },
    });
  }

  async submit(): Promise<void> {
    await this.whilePending(async () => {
      // The history may switch forms while the submission is sent: bind its outcome to this one.
      // Compare ids, since reopening the same form loads a new definition object.
      const form = this.store.form();
      const result = this.store.submit();
      if (!result) {
        for (const page of this.store.pages()) {
          if (page.visible) this.store.markPageTouched(page);
        }
        this.store.revealFirstInvalid();
        return;
      }

      if (!this.isPreview) {
        const submission = await this.repo.addSubmission(result.submission);
        if (!submission) {
          this.notifier.error('errors.unknown');
          return;
        }
        if (this.store.form()?.id === form?.id) this.lastSubmission.set(submission);
      }
      this.store.clearDraft(form);
      if (this.store.form()?.id === form?.id) this.submitted.set(true);
      this.notifier.ok(this.isPreview ? 'runner.preview.done' : 'runner.submitted');
    }, 'errors.unknown');
  }

  async downloadReceipt(): Promise<void> {
    const form = this.store.form();
    const submission = this.lastSubmission();
    if (!form || !submission) return;
    const name = formName(form, this.i18n);
    try {
      const blob = await submissionToPdf({ ...form, name }, submission, this.i18n);
      downloadBlob(blob, toSlug(this.i18n.t('pdf.receipt', { name })) + '.pdf');
    } catch {
      this.notifier.error('export.failed');
    }
  }

  fillAgain(): void {
    this.store.reset();
    this.submitted.set(false);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { page: 0 } });
  }

  /**
   * Answer of the start-over dialog: clears the answers (and the draft) when confirmed. Not while
   * the answers are being submitted: the submission settles first, and on failure they stay for
   * a retry.
   */
  protected confirmReset(ok: boolean): void {
    this.confirmingReset.set(false);
    if (ok && !this.isPending()) this.fillAgain();
  }
}
