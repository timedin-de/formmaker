import * as z from 'zod/mini';

import { type SavedDraft } from '../model/draft';
import { fieldValueSchema } from './fieldValue';

export const valuesMapSchema = z.record(z.string(), fieldValueSchema);

/** Not strict: drafts saved before `formVersion` was dropped still load. */
export const draftSchema = z.object({
  savedAt: z.number(),
  values: valuesMapSchema,
}) satisfies z.ZodMiniType<SavedDraft>;
