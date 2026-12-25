import { isChoice } from '@shared/helper';
import { NAME_PATTERN, type ElementDefinition, type FieldValue } from '@shared/model';

// Each quantifier stops where the next part starts, and none runs past a brace, so matching
// stays linear even on long malformed text. A filter argument is trimmed by `parseTemplate`.
const TEMPLATE_PATTERN = new RegExp(
  String.raw`\{\{\s*(${NAME_PATTERN})\s*(?:\|\s*([A-Za-z]+)\s*(?::([^{}]*))?)?\}\}`,
  'g',
);

type TemplateFilter = (value: FieldValue, arg: string | undefined) => string;

function formatValue(value: FieldValue): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.filter(Boolean).join(', ');
  if (typeof value === 'object') {
    if ('dataUrl' in value) return '[signature]';
    return '[file]';
  }
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

const FILTERS: Record<string, TemplateFilter> = {
  upper: (v) => formatValue(v).toUpperCase(),
  lower: (v) => formatValue(v).toLowerCase(),
  trim: (v) => formatValue(v).trim(),
  title: (v) =>
    formatValue(v).replace(/\w\S*/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()),
  number: (v, arg) => {
    const n = typeof v === 'number' ? v : Number(v);
    if (!Number.isFinite(n)) return formatValue(v);
    const digits = arg !== undefined ? Math.max(0, parseInt(arg, 10) || 0) : 2;
    return n.toLocaleString('en-US', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  },
  currency: (v, arg) => {
    const n = typeof v === 'number' ? v : Number(v);
    const currency = (arg || 'USD').toUpperCase();
    if (!Number.isFinite(n)) return `${n.toFixed(2)} ${currency}`;
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(n);
  },
  date: (v) => {
    if (!v) return '';
    const d = new Date(typeof v === 'number' ? v : String(v));
    if (Number.isNaN(d.getTime())) return String(v);
    // `Date` reads a date without a time as UTC: shown in local time, it could be the day before.
    const timeZone = /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? 'UTC' : undefined;
    return d.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      timeZone,
    });
  },
};

interface TemplateSegment {
  kind: 'text' | 'ref';
  value: string;
  filter?: string;
  arg?: string;
}

export function parseTemplate(template: string): TemplateSegment[] {
  const segments: TemplateSegment[] = [];
  let last = 0;
  TEMPLATE_PATTERN.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TEMPLATE_PATTERN.exec(template))) {
    const index = m.index;
    if (index > last) segments.push({ kind: 'text', value: template.slice(last, index) });
    segments.push({ kind: 'ref', value: m[1], filter: m[2], arg: m[3]?.trim() });
    last = index + m[0].length;
  }
  if (last < template.length) segments.push({ kind: 'text', value: template.slice(last) });
  return segments;
}

/** Substitute {{fieldId}} and {{fieldId | filter}} references against a values map. */
export function interpolateTemplate(
  template: string,
  values: Readonly<Record<string, FieldValue>>,
  filters: Record<string, TemplateFilter> = FILTERS,
): string {
  if (!template.includes('{{')) return template;
  return parseTemplate(template)
    .map((seg) => {
      if (seg.kind === 'text') return seg.value;
      const value = values[seg.value] ?? null;
      if (seg.filter && filters[seg.filter])
        return filters[seg.filter](value as FieldValue, seg.arg);
      return formatValue(value as FieldValue);
    })
    .join('');
}

/**
 * Values as templates should show them: choice answers hold option ids, which
 * are replaced by their labels. Ids of removed options render as nothing.
 */
export function templateValues(
  values: Readonly<Record<string, FieldValue>>,
  elements: Readonly<Record<string, ElementDefinition>>,
): Record<string, FieldValue> {
  const out: Record<string, FieldValue> = { ...values };
  for (const [id, value] of Object.entries(values)) {
    const el = elements[id];
    if (!el || !isChoice(el) || value === null || value === undefined) continue;
    const label = (v: unknown): string => el.options.find((o) => o.id === v)?.label ?? '';
    out[id] = Array.isArray(value) ? value.map(label) : label(value);
  }
  return out;
}

/**
 * Inverse of `templateValues` for one choice element: maps display labels to
 * the element's own option ids. Labels without a matching option are dropped.
 */
export function choiceValueFromLabels(
  el: Extract<ElementDefinition, { type: 'choice' | 'dropdown' | 'multiChoice' }>,
  value: FieldValue,
): FieldValue {
  const labels = (Array.isArray(value) ? value : [value]).filter(
    (v): v is string => typeof v === 'string' && v !== '',
  );
  const ids = labels
    .map((l) => el.options.find((o) => o.label === l)?.id)
    .filter((id): id is string => id !== undefined);
  if (el.type === 'multiChoice') return ids;
  return ids[0] ?? null;
}

/** Replaces the `{{fieldId}}` references found in `names` (old → new); the rest stays as written. */
export function renameTemplateReferences(
  template: string,
  names: Readonly<Record<string, string>>,
): string {
  // The id is the first name after `{{`, so replacing its first occurrence leaves filters alone.
  return template.replace(TEMPLATE_PATTERN, (match, id: string) =>
    Object.hasOwn(names, id) ? match.replace(id, names[id]) : match,
  );
}

/** Field ids referenced by a piped template. */
export function templateReferences(template: string): string[] {
  const refs = new Set<string>();
  TEMPLATE_PATTERN.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TEMPLATE_PATTERN.exec(template))) refs.add(m[1]);
  return [...refs];
}
