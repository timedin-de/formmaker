import {
  type FieldValue,
  type FileValue,
  type SignatureValue,
  type StoredFieldValue,
  type StoredFileValue,
} from '@shared/model';
import * as z from 'zod/mini';

/**
 * Whether `url` is a base64 data URL. Instead of `z.url()`, which is slow on many MB. The
 * content is searched for a wrong character rather than matched as a whole, which could exceed
 * the stack of the regex engine. Some browsers read an empty file as just `data:`.
 */
export function isBase64DataUrl(url: string): boolean {
  if (url === 'data:') return true;
  const comma = url.indexOf(',');
  if (!url.startsWith('data:') || !url.slice(0, comma).endsWith(';base64')) return false;
  const content = url.slice(comma + 1);
  return content.length % 4 === 0 && !/[^A-Za-z0-9+/]/.test(content.replace(/={1,2}$/, ''));
}

const fileInfo = { name: z.string(), size: z.number(), mimeType: z.string() };

const fileValueSchema = z.strictObject({
  ...fileInfo,
  dataUrl: z.string().check(z.refine(isBase64DataUrl)),
}) satisfies z.ZodMiniType<FileValue>;

const storedFileValueSchema = z.strictObject({
  ...fileInfo,
  id: z.string(),
}) satisfies z.ZodMiniType<StoredFileValue>;

const signatureValueSchema = z.strictObject({
  dataUrl: z.string().check(z.startsWith('data:image/png;base64,'), z.refine(isBase64DataUrl)),
  width: z.number(),
  height: z.number(),
  mimeType: z.literal('image/png'),
}) satisfies z.ZodMiniType<SignatureValue>;

const simpleValues = [z.string(), z.number(), z.boolean(), z.array(z.string())] as const;

/** An answer as the runner sends it, files with their content. */
export const fieldValueSchema = z.nullable(
  z.union([...simpleValues, z.array(fileValueSchema), signatureValueSchema]),
) satisfies z.ZodMiniType<FieldValue>;

/** An answer of a stored submission, files without their content. */
export const storedFieldValueSchema = z.nullable(
  z.union([...simpleValues, z.array(storedFileValueSchema), signatureValueSchema]),
) satisfies z.ZodMiniType<StoredFieldValue>;
