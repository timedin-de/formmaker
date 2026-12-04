import {
  Component,
  computed,
  DestroyRef,
  effect,
  type ElementRef,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSidenavModule } from '@angular/material/sidenav';
import { MatTabsModule } from '@angular/material/tabs';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, NavigationCancel, NavigationError, Router } from '@angular/router';
import { type FormDefinition } from '@shared/model/form.model';
import { pairwise, startWith } from 'rxjs';
import { downloadFormJson } from '../core/export/file';
import { formName, I18nService } from '../core/i18n';
import { Notifier } from '../core/notifier';
import { DesignerStore } from '../core/state/designer.store';
import { FormsRepository } from '../core/state/forms.repository';
import { BuilderCanvas } from './canvas';
import { EncryptionSettings } from './encryption-settings';
import { BuilderPalette } from './palette';
import { PropertiesModal } from './properties-modal';
import { PropertyPanel } from './property-panel';

@Component({
  imports: [
    FormsModule,
    MatToolbarModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatIconModule,
    MatInputModule,
    MatSidenavModule,
    MatTabsModule,
    MatTooltipModule,
    BuilderCanvas,
    BuilderPalette,
    EncryptionSettings,
    PropertyPanel,
  ],
  providers: [DesignerStore, PropertiesModal],
  selector: 'fm-builder',
  templateUrl: './builder.html',
  styleUrl: './builder.scss',
})
export class BuilderComponent {
  readonly store = inject(DesignerStore);
  private readonly repo = inject(FormsRepository);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly notifier = inject(Notifier);
  protected readonly i18n = inject(I18nService);
  protected readonly modal = inject(PropertiesModal);

  private readonly propertiesDialog = viewChild<ElementRef<HTMLDialogElement>>('properties');
  private readonly leaveDialog = viewChild<ElementRef<HTMLDialogElement>>('leave');
  /** Answers the open leave dialog for the navigation `id` (if known); see `canLeave`. */
  private readonly leaveAnswer = signal<{
    id: number | undefined;
    resolve: (leave: boolean) => void;
  } | null>(null);
  protected readonly leaving = computed(() => this.leaveAnswer() !== null);
  private destroyed = false;
  /** Counts the forms asked for by `?id=`; only the latest is loaded or previewed. */
  private loadRequests = 0;
  /**
   * Another form than the loaded one was asked for and is still loading. The loaded one
   * is hidden meanwhile, so it isn't edited or previewed under the other one's URL.
   */
  protected readonly loading = signal(false);
  private readonly encryptionDialog = viewChild<ElementRef<HTMLDialogElement>>('encryption');
  protected readonly encryptionOpen = signal(false);

  readonly formName = formName;

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.destroyed = true));
    effect(() => {
      for (const el of [this.propertiesDialog(), this.leaveDialog(), this.encryptionDialog()]) {
        const dialog = el?.nativeElement;
        if (dialog && !dialog.open && typeof dialog.showModal === 'function') dialog.showModal();
      }
    });
    // Leave as asked once the edits that held it up have arrived after all.
    effect(() => {
      if (this.leaving() && !this.store.unsaved()) untracked(() => this.answerLeave(true));
    });
    // A newer navigation (e.g. Back to another page of the form, which runs no guard)
    // cancels the one the dialog asks about, so its answer would go nowhere.
    this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      const asked = this.leaveAnswer();
      const ended = event instanceof NavigationCancel || event instanceof NavigationError;
      if (ended && asked && asked.id === event.id) this.closeLeaveDialog();
    });
    // Load the form `?id=` asks for. The builder never creates one (the list does), and
    // the route sends a URL without `?id=` to the list (see `app.routes.ts`).
    this.route.queryParams
      .pipe(startWith({ id: undefined, page: undefined }), pairwise(), takeUntilDestroyed())
      .subscribe(async ([oldParams, q]) => {
        const id: string | undefined = q.id;
        if (!id) return;
        const opened = oldParams.id !== id;
        if (opened && id === this.store._form()?.id) {
          // Back to the form still shown while another one loads: it is kept as it is,
          // since a fresh copy could be older than its edits.
          ++this.loadRequests;
          this.loading.set(false);
        } else if (opened) {
          const request = ++this.loadRequests;
          // Not once the builder was left or a newer `?id=` asked for another form, which
          // may have arrived first.
          const wanted = () => !this.destroyed && this.loadRequests === request;
          this.loading.set(true);
          let form: FormDefinition | undefined;
          try {
            // Edits of it still being sent (e.g. when coming back to it) arrive first.
            await this.store.sent(id);
            form = await this.repo.getForm(id);
          } catch (error) {
            if (!wanted()) return;
            this.loading.set(false);
            this.notifier.apiError(error, 'builder.loadFailed');
            this.router.navigate(['/']);
            return;
          }
          if (!wanted() || !form) return;
          this.store.load(form);
          this.loading.set(false);
          this.notifier.ok('builder.editing', { name: formName(form, this.i18n) });
        }
        // A page asked for while a form loads is selected once it is loaded, from the URL
        // as it is by then.
        if (this.loading()) return;
        const page: string | undefined = opened ? this.route.snapshot.queryParams['page'] : q.page;
        if (page && (opened || oldParams.page !== q.page)) {
          this.store.selectPage(page);
        }
        if (!page || opened || oldParams.page !== q.page) {
          this.router.navigate([], {
            relativeTo: this.route,
            queryParams: { page: this.store.activePageId() },
            queryParamsHandling: 'merge',
            // Only completes the URL: going back past it would just complete it again.
            replaceUrl: true,
          });
        }
      });

    // Element, option and page edits are sent in the background; report a failed one.
    effect(() => {
      const failed = this.store.patchError();
      if (!failed) return;
      this.store.patchError.set(null);
      this.notifier.apiError(failed.error, failed.message);
    });
  }

  protected onDialogClick(event: MouseEvent): void {
    if (event.target === this.propertiesDialog()?.nativeElement) {
      this.closePropertiesDialog();
    }
  }

  /**
   * Opens the runner once every edit has reached the server (see `DesignerStore.flush`),
   * unless the builder was left or another form was asked for meanwhile (even if it is
   * still loading).
   */
  async preview(): Promise<void> {
    if (this.loading()) return;
    const formId = this.store.form().id;
    const request = this.loadRequests;
    const saved = await this.store.flush();
    if (!saved || this.destroyed || this.loadRequests !== request || this.loading()) return;
    this.router.navigate(['/runner', formId]);
  }

  export(): void {
    const form = this.store.form();
    downloadFormJson(form, formName(form, this.i18n));
  }

  /**
   * Route guard: sends waiting edits, then leaves at once unless edits failed or are
   * still being sent. Then it shows them as unsaved and asks whether to leave anyway
   * (see `answerLeave`); once they arrive after all, it leaves without asking.
   */
  canLeave(): boolean | Promise<boolean> {
    // Otherwise waiting edits would be sent once the builder is gone, where a failure
    // goes unnoticed (a route change fires no `pagehide`).
    this.store.sendPending();
    if (!this.store.interruptLeave()) return true;
    // An earlier dialog closed already: this navigation canceled the one it asked about.
    const id = this.router.currentNavigation()?.id;
    return new Promise((resolve) => this.leaveAnswer.set({ id, resolve }));
  }

  protected answerLeave(leave: boolean): void {
    const answer = this.leaveAnswer();
    if (!answer) return;
    this.closeLeaveDialog();
    answer.resolve(leave);
  }

  private closeLeaveDialog(): void {
    this.leaveAnswer.set(null);
    const el = this.leaveDialog()?.nativeElement;
    if (el?.open) el.close();
  }

  protected onEncryptionDialogClick(event: MouseEvent): void {
    if (event.target === this.encryptionDialog()?.nativeElement) this.closeEncryptionDialog();
  }

  protected closeEncryptionDialog(): void {
    const el = this.encryptionDialog()?.nativeElement;
    if (el?.open) el.close();
    this.encryptionOpen.set(false);
  }

  protected closePropertiesDialog(): void {
    const el = this.propertiesDialog()?.nativeElement;
    if (el?.open) el.close();
    this.modal.close();
  }
}
