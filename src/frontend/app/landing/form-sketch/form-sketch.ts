import { Component, computed, input } from '@angular/core';
import { descendants } from '@shared/model/form-tree';
import {
  type ElementDefinition,
  type ElementType,
  type FormDefinition,
  scaleStepCount,
} from '@shared/model/form.model';

/** More elements than the drawing has room for, so a long page runs past its edge. */
const MAX_ELEMENTS = 8;
const MAX_OPTIONS = 3;

interface SketchElement {
  id: string;
  type: ElementType;
  /** Width on the page, in percent. */
  width: number;
  /** Length of the line that stands for the label, in percent of the element. */
  label: number;
  /** One entry per drawn option or scale value. */
  marks: number[];
}

/** Small drawing of the first page of a form: its real elements as lines, boxes and scales. */
@Component({
  selector: 'fm-form-sketch',
  templateUrl: './form-sketch.html',
  styleUrl: './form-sketch.scss',
  host: { 'aria-hidden': 'true' },
})
export class FormSketch {
  readonly form = input.required<FormDefinition>();

  protected readonly elements = computed<SketchElement[]>(() => {
    const form = this.form();
    const page = form.pages.at(0);
    if (!page) return [];
    return descendants(form, page)
      .filter((el) => el.type !== 'group')
      .slice(0, MAX_ELEMENTS)
      .map((el) => ({
        id: el.id,
        type: el.type,
        width: (el.width ?? 1) * 100,
        label: Math.min(80, 16 + el.label.length * 2),
        marks: Array.from({ length: markCount(el) }, (_, i) => i),
      }));
  });
}

function markCount(el: ElementDefinition): number {
  switch (el.type) {
    case 'choice':
    case 'multiChoice':
      return Math.min(MAX_OPTIONS, el.options.length);
    case 'scale': {
      const count = scaleStepCount(el);
      return Number.isFinite(count) ? count : 0;
    }
    default:
      return 0;
  }
}
