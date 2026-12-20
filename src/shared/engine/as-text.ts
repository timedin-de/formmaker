import type { ElementDefinition } from '@shared/model/form.model';
import type { Lang } from '@shared/model/lang';
import type { FieldValue } from '@shared/model/values.model';

/**
 * Yes/no as a text question shows a copied yes/no answer. The server writes readonly copies
 * too, so the words live here as well as in the UI translations (`value.yes` / `value.no`).
 */
const YES_NO: Record<Lang, readonly [string, string]> = {
  en: ['Yes', 'No'],
  de: ['Ja', 'Nein'],
};

/**
 * A copied answer as a text question shows it, the same in runner and server: labels joined,
 * yes/no in `lang`, dates in its locale. Choice answers arrive as labels already.
 */
export function answerAsText(source: ElementDefinition, value: FieldValue, lang: Lang): FieldValue {
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'boolean') return YES_NO[lang][value ? 0 : 1];
  if (typeof value === 'string' && isDateType(source.type)) {
    return localizeDate(value, source.type, lang);
  }
  return value;
}

export type DateType = 'date' | 'time' | 'dateTime';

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
