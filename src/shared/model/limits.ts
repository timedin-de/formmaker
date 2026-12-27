/*
 * Limits on what an author can enter. They apply to every write (PATCH, create, import) but
 * not to stored forms, so a form saved before a limit existed still loads.
 */

/** Max length of names, titles, labels and other one-line texts. */
export const SHORT_TEXT_MAX = 1000;

/** Max length of descriptions, subtitles, expressions and regex patterns. */
export const LONG_TEXT_MAX = 10_000;

/** Most rows a long text question may be high. */
export const MAX_TEXT_ROWS = 100;
