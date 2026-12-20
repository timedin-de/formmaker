/** UI languages. The server writes copies into readonly text questions in one of them too. */
export const LANGS = ['en', 'de'] as const;
export type Lang = (typeof LANGS)[number];
