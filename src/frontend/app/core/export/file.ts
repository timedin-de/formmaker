import { type FormDefinition, toPortableForm } from '@shared/model/form.model';
import { minifyForm } from '@shared/schemas';

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Safely turn an arbitrary name into a filesystem-friendly slug. */
export function toSlug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function downloadJSON(data: unknown, filename: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  downloadBlob(blob, filename);
}

/**
 * Download a form as a portable JSON file named after it. Its status stays out (every
 * import starts as a draft), and so do the fields import fills in (see `minifyForm`).
 */
export function downloadFormJson(form: FormDefinition, name: string): void {
  const { status: _status, ...exported } = minifyForm(toPortableForm(form));
  downloadJSON(exported, toSlug(name) + '.json');
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
