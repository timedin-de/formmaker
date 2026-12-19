import { CdkDrag, type CdkDragDrop, CdkDropList } from '@angular/cdk/drag-drop';
import {
  Component,
  computed,
  effect,
  type ElementRef,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { descendants, emptyConditionGroup, pageOf } from '@shared/model';
import type { Elements, ElementType, PageDefinition } from '@shared/model/form.model';
import { first } from 'rxjs';
import { I18nService } from '../core/i18n';
import { Notifier } from '../core/notifier';
import { type DesignerStore } from '../core/state/designer.store';
import { ConditionEditor } from './condition-editor';
import { canSortAt, DropDragState } from './drop-sort';
import { ElementRow } from './element-row';
import { BuilderPalette } from './palette';

/** Drop list DOM ids: groups use `dropList_<groupId>`, the page root uses `dropList_main`. */
const DROP_LIST_PREFIX = 'dropList_';
const MAIN_DROP_LIST = `${DROP_LIST_PREFIX}main`;

@Component({
  imports: [
    MatButtonModule,
    MatIconModule,
    MatInputModule,
    MatToolbarModule,
    FormsModule,
    MatTooltipModule,
    ElementRow,
    ConditionEditor,
    RouterLink,
    BuilderPalette,
    CdkDropList,
    CdkDrag,
  ],
  selector: 'fm-builder-canvas',
  providers: [DropDragState],
  templateUrl: './canvas.html',
  styleUrl: './canvas.scss',
})
export class BuilderCanvas {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly i18n = inject(I18nService);
  private readonly notifier = inject(Notifier);
  protected readonly canEnter = inject(DropDragState).canEnter;

  readonly store = input.required<DesignerStore>();

  protected readonly canSortAt = canSortAt;
  protected readonly mainDropList = MAIN_DROP_LIST;

  protected readonly page = computed(() => this.store().activePage());
  protected readonly dropLists = computed(() => {
    const page = this.page();
    const groups = page
      ? descendants(this.store().form(), page).filter((x) => x.type === 'group')
      : [];
    return [...groups.map((x) => `${DROP_LIST_PREFIX}${x.id}`), MAIN_DROP_LIST];
  });

  readonly paletteDialog = viewChild<ElementRef<HTMLDialogElement>>('palette');
  readonly paleteTarget = signal<false | ((type: ElementType) => void)>(false);
  /** Page shown before a referenced question switched away from it; see the constructor. */
  private pageBeforeReference: string | null = null;

  constructor() {
    effect(() => {
      const dialog = this.paletteDialog();
      if (!dialog) return;
      const el = dialog.nativeElement;
      if (!el.open && typeof el.showModal === 'function') el.showModal();
    });
    // Show the page of the question the expression caret is on, so it lights up (element-row),
    // and go back to the page shown before once the reference clears (e.g. the editor blurs).
    // Only a new reference switches; edits while it stays put leave the page as it is.
    effect(() => {
      const id = this.store().referencedId();
      untracked(() => {
        const current = this.page()?.id;
        if (!id) {
          if (this.pageBeforeReference && this.pageBeforeReference !== current) {
            this.showPage(this.pageBeforeReference);
          }
          this.pageBeforeReference = null;
          return;
        }
        const page = pageOf(this.store().form(), id);
        if (!page || page.id === current) return;
        this.pageBeforeReference ??= current ?? null;
        this.showPage(page.id);
      });
    });
  }

  async clonePage(page: PageDefinition): Promise<void> {
    try {
      const clone = await this.store().clonePage(page.id);
      if (clone) this.showPage(clone.id);
    } catch (error) {
      this.notifier.apiError(error, 'builder.clonePageFailed');
    }
  }

  removePage(page: PageDefinition): void {
    this.store().removePage(page.id);
  }

  async append(type: ElementType = 'text'): Promise<void> {
    const page = this.store().activePage() ?? (await this.store().addPage());
    await this.store().addElement(page.id, type);
  }

  selectPage(pageId: string) {
    this.route.queryParams.pipe(first()).subscribe((params) => {
      this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { ...params, page: pageId },
      });
    });
  }

  async drop(event: CdkDragDrop<Elements, Elements, string>): Promise<void> {
    const listId = event.container.id;
    const parentId =
      listId === MAIN_DROP_LIST ? this.page()?.id : listId.slice(DROP_LIST_PREFIX.length);
    if (!parentId) return;
    try {
      await this.store().moveElementTo(event.item.data, parentId, event.currentIndex);
    } catch (error) {
      this.notifier.apiError(error, 'row.moveFailed');
    }
  }
  readonly emptyGroup = emptyConditionGroup();

  onDialogClick(event: MouseEvent): void {
    const dialog = this.paletteDialog();
    if (dialog && event.target === dialog.nativeElement) this.paleteTarget.set(false);
  }

  async addPage(): Promise<void> {
    const { id } = await this.store().addPage();
    this.showPage(id);
  }

  /** Points `?page=` at `pageId`, which makes it the active page. */
  private showPage(pageId: string): void {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { page: pageId },
      queryParamsHandling: 'merge',
    });
  }
}
