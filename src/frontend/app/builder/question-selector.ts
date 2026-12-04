import { Component, computed, inject, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatSelectModule } from '@angular/material/select';
import { isQuestionOrGroup } from '@shared/helper';
import {
  childrenOf,
  type ElementDefinition,
  type ElementParent,
  type FormDocument,
  type GroupElement,
  type QuestionDefinition,
  type QuestionType,
} from '@shared/model';
import { I18nService } from '../core/i18n';

interface OptionRow {
  el: QuestionDefinition | GroupElement;
  depth: number;
  // false = heading only (a group in question mode, or a group failing the filter)
  selectable: boolean;
}

@Component({
  selector: 'fm-question-selector',
  templateUrl: './question-selector.html',
  styleUrl: './question-selector.scss',
  imports: [FormsModule, MatSelectModule, MatExpansionModule],
})
export class QuestionSelector {
  readonly form = input.required<FormDocument>();
  readonly model = input.required<string>();
  readonly selfId = input<string>();
  readonly label = input<string>();
  readonly questionType = input<QuestionType | 'group'>();
  readonly filterFn = input<(e: ElementDefinition) => boolean>();

  readonly selectChange = output<ElementDefinition>();

  protected readonly i18n = inject(I18nService);

  selected(selected: boolean, option: ElementDefinition) {
    if (selected) {
      this.selectChange.emit(option);
    }
  }

  // Options are a flat, depth-indented list per page: mat-select only registers mat-options
  // declared directly in its content, so nested groups can't be rendered via a recursive template.
  // Self and its subtree are skipped; subtrees without anything selectable are dropped. Rows keep
  // the original elements.
  readonly _pages = computed(() => {
    const form = this.form();
    const self = this.selfId();
    const questionType = this.questionType();
    const groupMode = questionType === 'group';
    const filterFn =
      this.filterFn() ?? ((e: ElementDefinition) => !questionType || questionType === e.type);

    const walk = (parent: ElementParent, depth: number): OptionRow[] =>
      childrenOf(form, parent).flatMap((e) => {
        if (!isQuestionOrGroup(e) || e.id === self) return [];
        const children = e.type === 'group' ? walk(e, depth + 1) : [];
        const selectable = groupMode === (e.type === 'group') && filterFn(e);
        return selectable || children.length ? [{ el: e, depth, selectable }, ...children] : [];
      });

    return form.pages.map((page) => ({ page, rows: walk(page, 0) })).filter((p) => !!p.rows.length);
  });
}
