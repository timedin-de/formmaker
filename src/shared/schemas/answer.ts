import { scaleValues, type FieldValue, type QuestionDefinition } from '@shared/model';
import * as z from 'zod/mini';

/**
 * File and signature answers by shape only: `fieldValueSchema` has already checked their
 * data URLs, and parsing a URL of many MB again would block the server for no gain.
 */
const fileShape = z.array(
  z.object({ name: z.string(), size: z.number(), mimeType: z.string(), dataUrl: z.string() }),
) satisfies z.ZodMiniType<FieldValue>;
const signatureShape = z.object({
  dataUrl: z.string(),
  width: z.number(),
  height: z.number(),
  mimeType: z.literal('image/png'),
}) satisfies z.ZodMiniType<FieldValue>;

/**
 * `HH:mm` or `HH:mm:ss`, whatever the interval: builder defaults and native inputs may add or
 * drop zero seconds. Whether the time is on the interval is checked by `validateElementValue`.
 */
const isoTime = z.union([z.iso.time({ precision: -1 }), z.iso.time({ precision: 0 })]);
const isoDateTime = z.union([
  z.iso.datetime({ local: true, precision: -1 }),
  z.iso.datetime({ local: true, precision: 0 }),
]);

/** Any complete ISO time, fractional seconds included: `HH:mm[:ss[.fff]]`. */
export const anyIsoTime = z.iso.time();
/** A complete ISO date-time with a zone (`Z` or `±hh:mm`), as `now()` gives it. */
export const zonedIsoDateTime = z.iso.datetime({ offset: true });
/** A complete ISO date-time without a zone, fractional seconds included. */
export const localIsoDateTime = z.iso.datetime({ local: true });

function optionIds(options: readonly { id: string }[]) {
  const ids = options.map((o) => o.id);
  return ids.length > 0 ? z.enum(ids as [string, ...string[]]) : z.never();
}

/**
 * The value shape a question accepts in a submission. The server checks every
 * answer against it before running the element's validation rules, so values
 * of the wrong type or format never reach storage. The runner's inputs produce
 * these shapes; its defaults go through `defaultAnswer`, which uses this schema.
 */
export function answerSchemaFor(el: QuestionDefinition): z.ZodMiniType<FieldValue> {
  return z.nullable(valueSchema(el));
}

function valueSchema(el: QuestionDefinition): z.ZodMiniType<FieldValue> {
  switch (el.type) {
    case 'text':
    case 'longText':
      // Expression defaults may compute a number into a text field.
      return z.union([z.string(), z.number()]);
    case 'number':
      return z.number();
    case 'boolean':
      return z.boolean();
    case 'date':
      return z.iso.date();
    case 'time':
      return isoTime;
    case 'dateTime':
      return isoDateTime;
    case 'choice':
    case 'dropdown':
      return optionIds(el.options);
    case 'multiChoice':
      return z.array(optionIds(el.options));
    case 'scale':
      // Exactly the values the runner offers (rounded like them).
      return z.number().check(z.refine((v) => scaleValues(el)?.includes(v) ?? false));
    case 'file':
      return fileShape;
    case 'signature':
      return signatureShape;
  }
}
