import { interpolateTemplate } from '@shared/engine';
import { dict, isChoice, isQuestion } from '@shared/helper';
import { childrenOf, type ElementParent } from '@shared/model/form-tree';
import type { ElementDefinition, FormDefinition } from '@shared/model/form.model';
import type { Submission } from '@shared/model/submission.model';
import type { FieldValue } from '@shared/model/values.model';
import type { ExportContext } from './context';

export interface ExportColumn {
  /** stable key used to look up the submission value. */
  fieldId: string;
  /** human-readable header. */
  label: string;
}

export type ExportColumnBlock =
  | { kind: 'page'; label: string; indent: number }
  | { kind: 'group'; label: string; indent: number }
  | { kind: 'field'; column: ExportColumn };

export interface ExportTable {
  columns: ExportColumn[];
  rows: Record<string, { text: string; additional?: unknown }>[];
}

/**
 * Flatten the form's questions into ordered export blocks: page headings,
 * then group headings followed by their fields, one level per nesting depth.
 * Sections (visual dividers) are skipped. Page and group headings are only
 * emitted when they contain at least one exported field.
 */
export function buildColumnBlocks(form: FormDefinition, ctx: ExportContext): ExportColumnBlock[] {
  const blocks: ExportColumnBlock[] = [];
  let pageNum = 0;
  for (const page of form.pages) {
    pageNum += 1;
    const collect = (parent: ElementParent, path: string[], indent: number): boolean => {
      let emitted = false;
      for (const el of childrenOf(form, parent)) {
        if (el.type === 'group') {
          const start = blocks.length;
          const nested = collect(el, [...path, el.label], indent + 1);
          if (nested) {
            blocks.splice(start, 0, { kind: 'group', label: el.label, indent });
            emitted = true;
          }
        } else if (el.type !== 'section') {
          blocks.push({
            kind: 'field',
            column: { fieldId: el.id, label: buildLabel(pageNum, [...path, el.label]) },
          });
          emitted = true;
        }
      }
      return emitted;
    };
    const start = blocks.length;
    const hasFields = collect(page, [], 0);
    if (hasFields) {
      blocks.splice(start, 0, {
        kind: 'page',
        label: page.title?.trim() || ctx.t('builder.pageN', { n: pageNum }),
        indent: 0,
      });
    }
  }
  return blocks;
}

/** Flatten the form's questions into export columns (groups keep a ` / ` path). */
export function buildColumns(form: FormDefinition, ctx: ExportContext): ExportColumn[] {
  return buildColumnBlocks(form, ctx)
    .filter((b): b is Extract<ExportColumnBlock, { kind: 'field' }> => b.kind === 'field')
    .map((b) => b.column);
}

function buildLabel(pageNum: number, path: string[]): string {
  const joined = path.join(' / ');
  return `P${pageNum}·${joined}`;
}

/**
 * Answers to choice questions hold option ids; replace them with the option labels.
 * Answers whose option was removed from the form after submitting show `export.removedOption`.
 */
export function displayValue(
  value: FieldValue | undefined,
  element: ElementDefinition | undefined,
  ctx: ExportContext,
): FieldValue | undefined {
  if (!element || value === null || value === undefined || value === '') return value;
  if (typeof value === 'string' && isDateType(element.type)) {
    return localizeDate(value, element.type, ctx.t('common.locale'));
  }
  if (!isChoice(element)) return value;
  const label = (id: unknown): string =>
    element.options.find((o) => o.id === id)?.label ?? ctx.t('export.removedOption');
  return Array.isArray(value) ? value.map(label) : label(value);
}

type DateType = 'date' | 'time' | 'dateTime';

export function isDateType(type: string): type is DateType {
  return type === 'date' || type === 'time' || type === 'dateTime';
}

/**
 * Date answers are wall-clock strings without a time zone (`yyyy-MM-dd`,
 * `HH:mm[:ss]`, `yyyy-MM-ddTHH:mm[:ss]`). Parse and format them in UTC so the
 * browser's time zone never shifts them: a local `Date` would move the day, or a
 * time skipped by a DST jump (`02:30` → `03:30`). Keep the stored text if it
 * cannot be parsed. Seconds are shown only when the value has them.
 */
export function localizeDate(value: string, type: DateType, locale: string | undefined): string {
  const time: Intl.DateTimeFormatOptions = {
    hour: '2-digit',
    minute: '2-digit',
    second: /\d{2}:\d{2}:\d{2}/.test(value) ? '2-digit' : undefined,
    timeZone: 'UTC',
  };
  if (type === 'date') {
    const date = new Date(`${value}T00:00Z`);
    return isNaN(date.getTime()) ? value : date.toLocaleDateString(locale, { timeZone: 'UTC' });
  }
  if (type === 'time') {
    const date = new Date(`1970-01-01T${value}Z`);
    return isNaN(date.getTime()) ? value : date.toLocaleTimeString(locale, time);
  }
  // The answer schema also accepts a trailing `Z`: don't add a second one.
  const date = new Date(value.endsWith('Z') ? value : `${value}Z`);
  return isNaN(date.getTime())
    ? value
    : date.toLocaleString(locale, { year: 'numeric', month: 'numeric', day: 'numeric', ...time });
}

/** Without an `element`, values are formatted as stored (no option labels). */
export function formatValueForExport(
  raw: FieldValue | undefined,
  element: ElementDefinition | undefined,
  ctx: ExportContext,
): {
  text: string;
  additional?: unknown;
} {
  const value = displayValue(raw, element, ctx);
  if (value === null || value === undefined) return { text: '' };
  if (typeof value === 'string') return { text: value };
  if (typeof value === 'number') return { text: String(value) };
  if (typeof value === 'boolean')
    return { text: ctx.t(value ? 'export.yes' : 'export.no'), additional: { boolean: value } };
  if (Array.isArray(value)) {
    return {
      text: value
        .map((item) => {
          if (typeof item === 'string') return item;
          if (typeof item === 'object' && 'name' in item) return item.name;
          return '';
        })
        .filter(Boolean)
        .join(', '),
    };
  }
  if (typeof value === 'object') {
    if ('dataUrl' in value) {
      return { text: ctx.t('export.signature'), additional: { dataUrl: value.dataUrl } };
    }
    return { text: ctx.t('export.attachment'), additional: value };
  }
  return { text: '' };
}

/**
 * A submission's answers as `{{fieldId}}` templates in an export show them: in the
 * same text as the answer column (option labels, localized dates, yes/no).
 */
export function exportTemplateValues(
  form: FormDefinition,
  values: Readonly<Record<string, FieldValue>>,
  ctx: ExportContext,
): Record<string, FieldValue> {
  const out = dict<FieldValue>();
  for (const [id, value] of Object.entries(values)) {
    out[id] = formatValueForExport(value, form.elements[id], ctx).text;
  }
  return out;
}

/**
 * Stand-ins for `{{fieldId}}` templates in text about many submissions at once
 * (the summary of the results PDF): each reference shows the question it reads.
 */
export function referenceLabels(form: FormDefinition): Record<string, FieldValue> {
  const out = dict<FieldValue>();
  for (const el of Object.values(form.elements)) {
    if (!isQuestion(el)) continue;
    out[el.id] = `[${interpolateTemplate(el.label, {}).trim()}]`;
  }
  return out;
}

export function rowForSubmission(
  form: FormDefinition,
  submission: Submission,
  columns: ExportColumn[],
  ctx: ExportContext,
): Record<string, { text: string; additional?: unknown }> {
  const row = dict<{ text: string; additional?: unknown }>();
  for (const column of columns) {
    row[column.fieldId] = formatValueForExport(
      submission.values[column.fieldId],
      form.elements[column.fieldId],
      ctx,
    );
  }
  return row;
}

export function buildExportTable(
  form: FormDefinition,
  submissions: Submission[],
  ctx: ExportContext,
): ExportTable {
  const columns = buildColumns(form, ctx);
  return {
    columns,
    rows: submissions.map((s) => rowForSubmission(form, s, columns, ctx)),
  };
}

export function tableToMd(table: ExportTable): string {
  const headers = table.columns.map((c) => c.label);
  const lines = [
    [
      { text: 'Submitted' },
      { text: 'Duration (s)' },
      ...headers.map((h) => ({
        text: h,
      })),
    ],
    ...table.rows.map((r) => {
      const values = table.columns.map((c) => r[c.fieldId] ?? '');
      return [{ text: '' }, { text: '' }, ...values];
    }),
  ];
  return lines
    .map((row, i) => {
      const cells = row.map((c) => c.text.replace(/\|/g, '\\|'));
      const body = cells.join(' | ');
      if (i === 0) return `| ${body} |\n| ${cells.map(() => '---').join(' | ')} |`;
      return `| ${body} |`;
    })
    .join('\n');
}
