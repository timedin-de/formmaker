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
import { ActivatedRoute, Router } from '@angular/router';
import { cryptoAvailable, EncryptionUnavailableError, sealSubmission } from '@shared/crypto';
import type { Submission } from '@shared/model/submission.model';
import { first, switchMap, tap } from 'rxjs';
import { downloadBlob, submissionToPdf, toSlug } from '../core/export';
import { formName, I18nService } from '../core/i18n';
import { MarkdownPipe } from '../core/markdown';
import { Notifier } from '../core/notifier';
import { PendingActions } from '../core/pending-actions';
import { ApiError } from '../core/state/api-error';
import { FormsRepository } from '../core/state/forms.repository';
import type { RunnerPage } from '../core/state/runner.model';
import { RunnerStore } from '../core/state/runner.store';
import { QuestionList } from './questionList/question-list';

@Component({
  imports: [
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

  protected pageSignal = computed<RunnerPage | null>(() => this.store.currentPage());
  /** Notice about encrypted answers, or why the form cannot encrypt them. */
  protected readonly encryptionNotice = computed(() => {
    const encryption = this.store.form()?.settings.encryption;
    if (!encryption) return null;
    if (!cryptoAvailable()) return { key: 'runner.insecure', warn: true } as const;
    if (!encryption.publicKey) return { key: 'runner.encryptionUnavailable', warn: true } as const;
    const key = encryption.mode === 'form' ? 'runner.encrypted' : 'runner.encryptedFields';
    return { key, warn: false } as const;
  });
  protected submitLabel = computed(
    () => this.store.form()?.settings?.submitLabel ?? this.i18n.t('runner.submit'),
  );

  constructor() {
    super();
    // The language code, not `common.locale`: it is a valid tag even if translations failed to load.
    this.store.locale = () => this.i18n.lang();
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
          if (form) {
            this.store.init(form);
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

  back(): void {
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
      const result = this.store.submit();
      if (!result) {
        for (const page of this.store.pages()) {
          if (page.visible) this.store.markPageTouched(page);
        }
        this.store.revealFirstInvalid();
        return;
      }
      const form = this.store.form();
      if (!form) return;
      try {
        const sealed = await sealSubmission(form, result.submission);
        const { encrypted: _encrypted, ...submission } = await this.repo.addSubmission(sealed);
        this.store.clearDraft();
        this.submitted.set(true);
        // The receipt is built here, from the answers in plain text; the server never had them.
        this.lastSubmission.set({ ...submission, values: result.submission.values });
        this.notifier.ok('runner.submitted');
      } catch (error) {
        if (error instanceof EncryptionUnavailableError) {
          this.notifier.error('runner.encryptionUnavailable');
        } else if (form.settings.encryption && error instanceof ApiError && error.status === 409) {
          // The owner's key changed: a reload must fetch the form with the new one.
          this.repo.forgetForm(form.id);
          this.notifier.error('runner.encryptionKeyChanged');
        } else throw error;
      }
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

  goHome(): void {
    void this.router.navigate(['/']);
  }
}
