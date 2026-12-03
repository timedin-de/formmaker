import { catchFn } from '@shared/helper';
import * as z from 'zod/mini';

export const FORMS_CACHE_KEY = 'formmaker.cache.forms.v1';
export const FORM_CACHE_PREFIX = 'formmaker.cache.form.v1.';
export const SUBMISSIONS_CACHE_PREFIX = 'formmaker.cache.submissions.v1.';

export const FORMS_CACHE_TTL_MS = 60_000;
export const SUBMISSIONS_CACHE_TTL_MS = 30_000;

interface CacheEntry<T> {
  cachedAt: number;
  value: T;
}

const entrySchema = z.strictObject({ cachedAt: z.number(), value: z.unknown() });

/**
 * The cached value of `key` while younger than `maxAgeMs`. The value is only validated
 * once the entry is known to be fresh; a malformed entry is removed.
 */
export function readCache<T>(schema: z.ZodMiniType<T>, key: string, maxAgeMs: number): T | null {
  const { data: entry } = catchFn(() =>
    entrySchema.parse(JSON.parse(localStorage.getItem(key) ?? '')),
  );
  if (entry && Date.now() - entry.cachedAt >= maxAgeMs) return null;

  const { data: value } = catchFn(() => (entry ? schema.parse(entry.value) : null));
  if (value !== null) return value;

  catchFn(() => localStorage.removeItem(key));
  return null;
}

export function writeCache<T>(key: string, value: T): void {
  catchFn(() =>
    localStorage.setItem(
      key,
      JSON.stringify({ cachedAt: Date.now(), value } satisfies CacheEntry<T>),
    ),
  );
}

export function removeCache(key: string): void {
  catchFn(() => localStorage.removeItem(key));
}

/** Drop cached API responses when the authenticated user changes. */
export function clearApiCache(): void {
  catchFn(() => {
    for (let index = localStorage.length - 1; index >= 0; index -= 1) {
      const key = localStorage.key(index);
      if (key?.startsWith('formmaker.cache.')) localStorage.removeItem(key);
    }
  });
}
