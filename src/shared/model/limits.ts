/*
 * Limits on what an author can enter. They apply to every write (PATCH, create, import) but
 * not to stored forms, so a form saved before a limit existed still loads.
 */

/** Max length of the unit of a number question, which shares the line with the number. */
export const UNIT_MAX = 20;

/** Max length of the labels at the two ends of a scale. */
export const SCALE_LABEL_MAX = 100;

/** Max length of form names and page titles. */
export const TITLE_MAX = 200;

/** Max length of question and option labels, placeholders, messages and other one-line texts. */
export const SHORT_TEXT_MAX = 1000;

/** Max length of descriptions, subtitles, expressions and regex patterns. */
export const LONG_TEXT_MAX = 10_000;

/** Most rows a long text question may be high. */
export const MAX_TEXT_ROWS = 100;
