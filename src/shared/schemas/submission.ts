import * as z from 'zod/mini';
import { catchFn } from '../helper';
import { LANGS, type Submission, type SubmissionCreate } from '../model';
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

export const submissionsSchema = z.array(submissionSchema);
