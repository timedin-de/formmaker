import * as z from 'zod/mini';
import { LONG_TEXT_MAX, SHORT_TEXT_MAX } from '../model';

/** A name, title, label or other one-line text as an author sends it. */
export const shortTextSchema = z.string().check(z.maxLength(SHORT_TEXT_MAX));

/** A description, expression or other long text as an author sends it. */
export const longTextSchema = z.string().check(z.maxLength(LONG_TEXT_MAX));
