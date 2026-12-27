import * as z from 'zod/mini';
import { LONG_TEXT_MAX, SCALE_LABEL_MAX, SHORT_TEXT_MAX, TITLE_MAX, UNIT_MAX } from '../model';

/** The unit of a number question as an author sends it. */
export const unitSchema = z.string().check(z.maxLength(UNIT_MAX));

/** The label of a scale end as an author sends it. */
export const scaleLabelSchema = z.string().check(z.maxLength(SCALE_LABEL_MAX));

/** A form name or page title as an author sends it. */
export const titleSchema = z.string().check(z.maxLength(TITLE_MAX));

/** A label, placeholder, message or other one-line text as an author sends it. */
export const shortTextSchema = z.string().check(z.maxLength(SHORT_TEXT_MAX));

/** A description, expression or other long text as an author sends it. */
export const longTextSchema = z.string().check(z.maxLength(LONG_TEXT_MAX));
