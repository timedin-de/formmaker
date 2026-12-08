import { Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import { Router, RouterLink } from '@angular/router';
import { countQuestions } from '@shared/model/form-tree';
import { type FormDefinition, type FormWithOwner } from '@shared/model/form.model';
import { ConfirmDialog, FormImportModal } from '../core/components';
import { downloadFormJson } from '../core/export/file';
import { FormImportService } from '../core/export/import';
import { FORM_STATUS_ICONS } from '../core/form-status';
import { formName, I18nService } from '../core/i18n';
import { MarkdownPipe } from '../core/markdown';
import { Notifier } from '../core/notifier';
import { FormsRepository } from '../core/state/forms.repository';

interface PendingDelete {
  form: FormDefinition;
  message: string;
  word: string | undefined;
}

@Component({
  imports: [
    RouterLink,
    MatButtonModule,
    MatIconModule,
    MatCardModule,
    MatDividerModule,
    MarkdownPipe,
    MatTooltip,
    FormImportModal,
    ConfirmDialog,
    MatMenuModule,
  ],
  selector: 'fm-landing',
  templateUrl: './landing.html',
  styleUrl: './landing.scss',
})
export class LandingComponent {
  private readonly repo = inject(FormsRepository);
  private readonly notifier = inject(Notifier);
  private readonly router = inject(Router);
  protected readonly i18n = inject(I18nService);
  readonly forms = signal<FormWithOwner[] | undefined>(undefined);
  private readonly importService = inject(FormImportService);

  private timedOutCloser: number | undefined;
  protected showTextModal = signal(false);
  /** The form whose deletion the confirm dialog asks about. */
  protected readonly pendingDelete = signal<PendingDelete | null>(null);
  /**
   * True while `remove` counts submissions. Delete is then only aria-disabled
   * (`disabledInteractive`), so it keeps the focus the dialog hands back on cancel.
   */
  protected readonly countingForDelete = signal(false);
  /** True while `createForm` waits for the new form. */
  protected readonly creating = signal(false);

  readonly formName = formName;
  readonly STATUS_ICONS = FORM_STATUS_ICONS;

  constructor() {
    void this.repo.init().then(() => this.refresh());
  }

  async refresh(): Promise<void> {
    this.forms.set(await this.repo.listForms());
  }

  readonly countQuestions = countQuestions;

  updated(form: FormDefinition) {
    if (!form.updatedAt)
      return { date: this.i18n.t('landing.updated'), time: this.i18n.t('landing.updated') };
    const date = new Date(form.updatedAt);

    return { date: date.toLocaleDateString(), time: date.toLocaleTimeString() };
  }

  exportJson(form: FormDefinition): void {
    downloadFormJson(form, formName(form, this.i18n));
  }

  ownerLabel(form: FormWithOwner): string {
    return form.owner?.email ?? this.i18n.t('landing.ownerUnknown');
  }

  ownerInitials(form: FormWithOwner): string {
    const localPart = form.owner?.email.split('@')[0]?.trim() ?? '';
    const parts = localPart.split(/[._-]+/).filter(Boolean);
    const initials = parts
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('');
    return initials || '?';
  }

  async copyShareLink(form: FormDefinition): Promise<void> {
    const url = `${location.origin}/runner/${form.id}`;
    try {
      await navigator.clipboard.writeText(url);
      // Drafts are copied too, to share once published, but nobody can open them yet.
      this.notifier.ok(form.status === 'draft' ? 'landing.linkCopiedDraft' : 'landing.linkCopied');
    } catch {
      this.notifier.errorText(url);
    }
  }

  async onImport(event: Event): Promise<void> {
    const form = await this.importService.onImport(event);
    if (!form) return;
    await this.refresh();
  }

  mouseEnter(trigger: { openMenu: () => void }) {
    if (this.timedOutCloser) {
      clearTimeout(this.timedOutCloser);
    }
    trigger.openMenu();
  }

  mouseLeave(trigger: { closeMenu: () => void }) {
    this.timedOutCloser = setTimeout(() => {
      trigger.closeMenu();
    }, 50);
  }

  /**
   * Creates a blank form and opens it in the builder. Only here: the builder just opens
   * forms, so no URL (a reload, Back, a bookmark) creates one.
   */
  async createForm(): Promise<void> {
    // One at a time, so a double click doesn't create two forms.
    if (this.creating()) return;
    this.creating.set(true);
    try {
      const form = await this.repo.newForm(this.i18n.t('builder.pageN', { n: 1 }));
      await this.router.navigate(['/builder'], { queryParams: { id: form.id } });
    } catch (error) {
      this.notifier.apiError(error, 'landing.createFailed');
    } finally {
      this.creating.set(false);
    }
  }

  async importText(raw: string | null): Promise<void> {
    if (raw === null) return this.showTextModal.set(false);
    const form = await this.importService.importJson(raw);
    if (!form) return;
    const name = formName(form, this.i18n);
    this.showTextModal.set(false);
    await this.refresh();
    this.notifier.ok('landing.imported', { name });
  }

  /**
   * Asks before deleting `form`, naming how many submissions go with it. Like clearing
   * them, losing submissions needs the confirm word typed, also when they can't be counted.
   */
  async remove(form: FormDefinition): Promise<void> {
    // One at a time, so a slower count can't swap the form the dialog asks about.
    if (this.countingForDelete()) return;
    this.countingForDelete.set(true);
    const name = formName(form, this.i18n);
    const word = this.i18n.t('confirm.word');
    try {
      // Fresh, so submissions sent since the list was cached still demand the typed word.
      const n = (await this.repo.submissionsFor(form.id, { fresh: true })).length;
      const message = this.i18n.t('landing.deleteText', { name, n });
      this.pendingDelete.set({ form, message, word: n > 0 ? word : undefined });
    } catch {
      const message = this.i18n.t('landing.deleteTextUnknown', { name });
      this.pendingDelete.set({ form, message, word });
    } finally {
      this.countingForDelete.set(false);
    }
  }

  async confirmRemove(ok: boolean): Promise<void> {
    const pending = this.pendingDelete();
    this.pendingDelete.set(null);
    if (!ok || !pending) return;
    await this.repo.deleteForm(pending.form.id);
    await this.refresh();
  }
}
