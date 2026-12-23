import * as z from 'zod/mini';
import { catchFn } from '../helper';
import { LANGS, type Submission, type SubmissionCreate, type SubmissionsPage } from '../model';
import { fieldValueSchema, storedFieldValueSchema } from './fieldValue';

/** Whether `Intl` knows `timeZone`, such as `Europe/Berlin`. */
export function isTimeZone(timeZone: string): boolean {
  return !catchFn(() => new Intl.DateTimeFormat('en-US', { timeZone })).error;
}

const idSchema = z.string().check(z.minLength(1), z.maxLength(128));

export const submissionCreateSchema = z.strictObject({
  formId: idSchema,
  durationMs: z.number().check(z.nonnegative()),
  values: z.record(idSchema, fieldValueSchema),
  clientData: z.optional(
    z.strictObject({
      lang: z.optional(z.enum(LANGS)),
      timeZone: z.optional(z.string().check(z.maxLength(64), z.refine(isTimeZone))),
    }),
  ),
}) satisfies z.ZodMiniType<SubmissionCreate>;

/** A stored submission; `clientData` is not stored, and files are without their content. */
export const submissionSchema = z.object({
  ...z.omit(submissionCreateSchema, { clientData: true, values: true }).shape,
  values: z.record(idSchema, storedFieldValueSchema),
  id: idSchema,
  submittedAt: z.iso.datetime(),
}) satisfies z.ZodMiniType<Submission>;

export const submissionsPageSchema = z.object({
  items: z.array(submissionSchema),
  next: z.optional(z.string()),
  total: z.number(),
}) satisfies z.ZodMiniType<SubmissionsPage>;

export const DEFAULT_SUBMISSIONS_LIMIT = 50;
export const MAX_SUBMISSIONS_LIMIT = 500;

/** The place of a submission in the listing; the page after it starts with the next older one. */
export type SubmissionCursor = Pick<Submission, 'submittedAt' | 'id'>;

/** The cursor as sent to clients, which pass it back unchanged. */
export function formatSubmissionCursor({ submittedAt, id }: SubmissionCursor): string {
  return `${submittedAt},${id}`;
}

const submissionCursorSchema = z.pipe(
  z.string().check(z.regex(/^[^,]+,.+$/)),
  z.transform((cursor): SubmissionCursor => {
    const comma = cursor.indexOf(',');
    return { submittedAt: cursor.slice(0, comma), id: cursor.slice(comma + 1) };
  }),
);

/** The query of a submissions listing. */
export const submissionsQuerySchema = z.object({
  limit: z._default(
    z.coerce.number().check(z.int(), z.gte(1), z.lte(MAX_SUBMISSIONS_LIMIT)),
    DEFAULT_SUBMISSIONS_LIMIT,
  ),
  cursor: z.optional(submissionCursorSchema),
});
export type SubmissionsQuery = z.infer<typeof submissionsQuerySchema>;
