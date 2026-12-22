import * as z from 'zod/mini';
import { catchFn } from '../helper';
import { LANGS, type Submission, type SubmissionCreate } from '../model';
import { fieldValueSchema } from './fieldValue';

/** Whether `Intl` knows `timeZone`, such as `Europe/Berlin`. */
export function isTimeZone(timeZone: string): boolean {
  return !catchFn(() => new Intl.DateTimeFormat('en-US', { timeZone })).error;
}

export const submissionCreateSchema = z.strictObject({
  formId: z.string().check(z.minLength(1), z.maxLength(128)),
  durationMs: z.number().check(z.nonnegative()),
  values: z.record(z.string().check(z.minLength(1), z.maxLength(128)), fieldValueSchema),
  clientData: z.optional(
    z.strictObject({
      lang: z.optional(z.enum(LANGS)),
      timeZone: z.optional(z.string().check(z.maxLength(64), z.refine(isTimeZone))),
    }),
  ),
}) satisfies z.ZodMiniType<SubmissionCreate>;

/** A stored submission; `clientData` is not stored. */
export const submissionSchema = z.object({
  ...z.omit(submissionCreateSchema, { clientData: true }).shape,
  id: z.string().check(z.minLength(1), z.maxLength(128)),
  submittedAt: z.iso.datetime(),
}) satisfies z.ZodMiniType<Submission>;

export const submissionsSchema = z.array(submissionSchema);
