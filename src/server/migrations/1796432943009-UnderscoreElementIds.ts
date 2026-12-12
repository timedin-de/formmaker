import type { MigrationInterface, QueryRunner } from 'typeorm';
import { isObject, parse, rewrite, rewriteSubmissions, type JsonObject } from './json-documents.js';

/** What expressions read as one name (`ELEMENT_ID_RE` when this was written). */
const READABLE = /^[A-Za-z][A-Za-z0-9_]*$/;

/**
 * Characters that continue a name around an id. Not `-`: `a-b` of two ids written
 * without spaces renames both (longer ids are tried first, so `first-name` stays whole).
 */
const NAME_CHAR = '[A-Za-z0-9_.]';

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A quoted string in an expression: text, no reference. */
const STRING_LITERAL = String.raw`'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"`;

/** The id at the start of a `{{…}}` template. */
const TEMPLATE_ID = /(\{\{\s*)([^\s|}]+)/g;

/** Renames ids where a form references them. */
interface Renamer {
  id(id: string): string;
  expression(text: string): string;
  template(text: string): string;
}

/**
 * A renamer from `to`, which gives the new id of an id (undefined: it stays), and
 * `idPattern`, which finds ids in expressions (null: none to find).
 */
function renamer(to: (id: string) => string | undefined, idPattern: string | null): Renamer {
  const code = idPattern ? new RegExp(`${STRING_LITERAL}|${idPattern}`, 'g') : null;
  return {
    id: (id) => to(id) ?? id,
    expression: (text) =>
      code
        ? text.replace(code, (match) => (/^['"]/.test(match) ? match : (to(match) ?? match)))
        : text,
    template: (text) =>
      text.replace(TEMPLATE_ID, (_, open: string, id: string) => `${open}${to(id) ?? id}`),
  };
}

/** Sets `object[key]` to `change` of it when it is a string. */
function update(object: JsonObject, key: string, change: (text: string) => string): void {
  const value = object[key];
  if (typeof value === 'string') object[key] = change(value);
}

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function renameChildren(parent: JsonObject, rename: Renamer): void {
  if (!Array.isArray(parent.children)) return;
  parent.children = parent.children.map((id) => (typeof id === 'string' ? rename.id(id) : id));
}

function renameConditions(group: unknown, rename: Renamer): void {
  if (!isObject(group)) return;
  // An empty field id is the editor's "unset", no reference.
  const reference = (id: string) => id && rename.id(id);
  for (const condition of list(group.conditions)) {
    if (!isObject(condition)) continue;
    update(condition, 'fieldId', reference);
    for (const operand of [condition.operand, condition.operandTo]) {
      if (isObject(operand) && operand.kind === 'field') update(operand, 'fieldId', reference);
    }
  }
  for (const nested of list(group.groups)) renameConditions(nested, rename);
}

function renameElement(element: JsonObject, rename: Renamer): void {
  update(element, 'id', rename.id);
  renameChildren(element, rename);
  renameConditions(element.enabledWhen, rename);
  for (const key of ['label', 'description', 'placeholder']) update(element, key, rename.template);
  // Calculations of older versions.
  update(element, 'expression', rename.expression);
  const defaultValue = element.defaultValue;
  if (isObject(defaultValue) && defaultValue.kind === 'expression')
    update(defaultValue, 'expression', rename.expression);
  if (isObject(defaultValue) && defaultValue.kind === 'fromField')
    update(defaultValue, 'fieldId', rename.id);
  for (const rule of list(element.validations)) {
    if (!isObject(rule)) continue;
    update(rule, 'expression', rename.expression);
    update(rule, 'message', rename.template);
  }
}

/**
 * Renames the ids of `form` and every reference to them (children, conditions, defaults,
 * expressions, templates), leaving static values and other text alone; true marks a change.
 */
function renameForm(form: JsonObject, rename: Renamer): boolean {
  const before = JSON.stringify(form);
  for (const page of list(form.pages)) {
    if (!isObject(page)) continue;
    update(page, 'id', rename.id);
    renameChildren(page, rename);
    renameConditions(page.enabledWhen, rename);
  }
  if (isObject(form.elements)) {
    form.elements = Object.fromEntries(
      Object.entries(form.elements).map(([id, element]) => {
        if (isObject(element)) renameElement(element, rename);
        return [rename.id(id), element];
      }),
    );
  }
  return JSON.stringify(form) !== before;
}

/** Renames the answer keys of `submission`, not the answers; true marks a change. */
function renameAnswers(submission: JsonObject, rename: Renamer): boolean {
  if (!isObject(submission.values)) return false;
  const entries = Object.entries(submission.values);
  if (entries.every(([id]) => rename.id(id) === id)) return false;
  submission.values = Object.fromEntries(entries.map(([id, value]) => [rename.id(id), value]));
  return true;
}

/** A bare uuid, the generated id of older versions. */
const BARE_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** An id readable in expressions that no other id or answer key of the form has yet. */
function readableId(id: string, prefix: 'q' | 'page', taken: Set<string>): string {
  let base = id.replace(/[^A-Za-z0-9_]/g, '_');
  if (BARE_UUID.test(id) || !/^[A-Za-z]/.test(base)) base = `${prefix}_${base}`;
  let next = base;
  for (let n = 2; taken.has(next); n += 1) next = `${base}_${n}`;
  taken.add(next);
  return next;
}

/**
 * New ids for the elements and pages of `form` that expressions cannot read. `answerKeys`,
 * the answer keys of its submissions, are taken too: those of deleted elements stay.
 */
function unreadableIds(form: JsonObject, answerKeys: Iterable<string>): Map<string, string> {
  const elementIds = isObject(form.elements) ? Object.keys(form.elements) : [];
  const pageIds = list(form.pages)
    .map((page) => (isObject(page) ? page.id : undefined))
    .filter((id): id is string => typeof id === 'string');
  const taken = new Set(
    [...elementIds, ...pageIds, ...answerKeys].filter((id) => READABLE.test(id)),
  );
  const renames = new Map<string, string>();
  for (const id of elementIds) if (!READABLE.test(id)) renames.set(id, readableId(id, 'q', taken));
  for (const id of pageIds)
    if (!READABLE.test(id) && !renames.has(id)) renames.set(id, readableId(id, 'page', taken));
  return renames;
}

/**
 * Renames the ids of `renames`. Expressions read an empty id as nothing and one of digits,
 * signed or not, as a number, so none of them is renamed there.
 */
function idRenamer(renames: ReadonlyMap<string, string>): Renamer {
  // Longest first, so none shadows another.
  const ids = [...renames.keys()]
    .filter((id) => !/^[-+]?[\d.]*$/.test(id))
    .sort((a, b) => b.length - a.length)
    .map(escape);
  const pattern = ids.length ? `(?<!${NAME_CHAR})(?:${ids.join('|')})(?!${NAME_CHAR})` : null;
  return renamer((id) => renames.get(id), pattern);
}

/** The answer keys of the stored submissions, by form id. */
async function answerKeys(queryRunner: QueryRunner): Promise<Map<string, Set<string>>> {
  const rows: { form_id: string; document: string }[] = await queryRunner.query(
    'SELECT form_id, document FROM submissions',
  );
  const keys = new Map<string, Set<string>>();
  for (const row of rows) {
    const values = parse(row.document)?.values;
    if (!isObject(values)) continue;
    const formKeys = keys.get(row.form_id) ?? new Set<string>();
    for (const key of Object.keys(values)) formKeys.add(key);
    keys.set(row.form_id, formKeys);
  }
  return keys;
}

/** A generated question or page id whose uuid parts are joined by `_`. */
const UNDERSCORED_ID = String.raw`\b(?:q|page)_[0-9a-f]{8}(?:_[0-9a-f]{4}){3}_[0-9a-f]{12}\b`;

/** Joins the uuid parts of generated ids with `-` again. */
const hyphenate = renamer((id) => {
  if (!new RegExp(`^${UNDERSCORED_ID}$`).test(id)) return undefined;
  const [prefix, ...uuid] = id.split('_');
  return `${prefix}_${uuid.join('-')}`;
}, UNDERSCORED_ID);

/**
 * Question and page ids must read as one name in expressions, where `-` is a minus and
 * `.` is kept for property access: generated ids join their uuid parts with `_` instead
 * of `-`, and ids from older versions (bare uuids, hand-written ones like `first-name`
 * or `address.street`) get a readable one. Every reference in the form and the answer
 * keys of its submissions are renamed along with it.
 */
export class UnderscoreElementIds1796432943009 implements MigrationInterface {
  name = 'UnderscoreElementIds1796432943009';

  async up(queryRunner: QueryRunner): Promise<void> {
    const keys = await answerKeys(queryRunner);
    const renamers = new Map<string, Renamer>();
    await rewrite(queryRunner, 'forms', (form) => {
      const formKeys = typeof form.id === 'string' ? (keys.get(form.id) ?? []) : [];
      const renames = unreadableIds(form, formKeys);
      if (renames.size === 0) return false;
      const rename = idRenamer(renames);
      if (typeof form.id === 'string') renamers.set(form.id, rename);
      return renameForm(form, rename);
    });
    // Only the submissions of renamed forms, one form at a time.
    for (const [formId, rename] of renamers) {
      await rewriteSubmissions(queryRunner, formId, (submission) =>
        renameAnswers(submission, rename),
      );
    }
  }

  /** Generated ids get their `-` back; other renamed ids stay, older versions read them too. */
  async down(queryRunner: QueryRunner): Promise<void> {
    await rewrite(queryRunner, 'forms', (form) => renameForm(form, hyphenate));
    await rewrite(queryRunner, 'submissions', (submission) => renameAnswers(submission, hyphenate));
  }
}
