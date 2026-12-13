export type ElementId = string;
export type PageId = string;
export type FormId = string;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export function uuid(): string {
  return crypto.randomUUID();
}

/**
 * A character that continues a name in expressions and `{{…}}` templates. No `-`: `a-b`
 * is a subtraction there. No `.`: it stays free for property access.
 */
export const NAME_PART_RE = /[A-Za-z0-9_]/;

/** A name as expressions and `{{…}}` templates read it. */
export const NAME_PATTERN = `[A-Za-z]${NAME_PART_RE.source}*`;

/**
 * The only element id there is: a generated one, `q_` and a uuid without its `-`, so
 * expressions read it as one name. Never hand-written.
 */
export const ELEMENT_ID_RE = /^q_[0-9a-f]{32}$/;

/** Generated ids drop the `-` of their uuid, see `ELEMENT_ID_RE`. */
export function elementId(prefix: 'q' | 'submission' | 'page'): ElementId {
  return `${prefix}_${uuid().replaceAll('-', '')}`;
}
