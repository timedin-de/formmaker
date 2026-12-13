import { randomUUID } from 'node:crypto';
import type { MigrationInterface, QueryRunner } from 'typeorm';
import { isObject, rewrite, rewriteSubmissions, type JsonObject } from './json-documents.js';

/** The only element id this version accepts (`ELEMENT_ID_RE` when this was written). */
const VALID_ID = /^q_[0-9a-f]{32}$/;

/** A generated question id of older versions, its uuid parts joined by `-`. */
const HYPHENATED_ID = /^q_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** A name starts with a letter or `_`, in older versions and this one. */
const NAME_START = /[A-Za-z_]/;

/** How a version reads the rest of a name in expressions. */
interface Grammar {
  part: RegExp;
  /** `-` goes on a name, so `a-b` is one name. */
  legacy: boolean;
}

/** Older versions, frozen here: `first-name` was one name. */
const OLD: Grammar = { part: /[A-Za-z0-9_.-]/, legacy: true };

/** This version (`NAME_PART_RE` when this was written): `-` is a minus. */
const CURRENT: Grammar = { part: /[A-Za-z0-9_]/, legacy: false };

/** A word expressions read as a literal or an operator, never as a name. */
const isKeyword = (word: string) =>
  /^(?:true|false|null)$/.test(word) || /^(?:and|or|not)$/i.test(word);

/** A `(` after a name, maybe after whitespace: the name is a called function. */
const CALL = /\s*\(/y;

/** A `{{…}}` template of older versions; its first group is the referenced id. */
const TEMPLATE = /\{\{\s*([A-Za-z][A-Za-z0-9_.-]*)\s*(?:\|\s*[A-Za-z]+\s*(?::[^{}]*)?)?\}\}/g;

/**
 * The new name of `name` in older versions' grammar: its new id, or for a name that is no
 * id, like `a-b` of two ids written without spaces, its `-` parts that are, the longest
 * first (older versions read `a-b` as one unknown name, so the author meant a subtraction).
 * Undefined: it stays.
 */
function renameName(name: string, to: (id: string) => string | undefined): string | undefined {
  const whole = to(name);
  if (whole !== undefined || !name.includes('-')) return whole;
  const parts = name.split('-');
  const out: string[] = [];
  let changed = false;
  for (let i = 0; i < parts.length;) {
    let next: string | undefined;
    let j = parts.length;
    for (; j > i && next === undefined; j -= 1) {
      const part = parts.slice(i, j).join('-');
      // Only names: in `a-1` the `1` is a number, whatever the ids.
      if (NAME_START.test(part[0] ?? '') && !isKeyword(part)) next = to(part);
    }
    if (next === undefined) {
      out.push(parts[i]);
      i += 1;
    } else {
      out.push(next);
      changed = true;
      i = j + 1;
    }
  }
  return changed ? out.join('-') : undefined;
}

/**
 * Renames the names of the expression `text` with `to`, reading it with `grammar`:
 * strings, numbers, operators, keywords and called functions stay as written. Read with
 * this version's grammar, the result is for older versions, so a `-` right after a name
 * gets a space before it, or they would read it as part of the name (`a- 1` as `a-`).
 */
function renameNames(
  text: string,
  to: (id: string) => string | undefined,
  grammar: Grammar,
): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    let end = i + 1;
    if (ch === '"' || ch === "'") {
      while (end < text.length && text[end] !== ch) end += text[end] === '\\' ? 2 : 1;
      end = Math.min(end + 1, text.length);
    } else if (/\d/.test(ch) || (ch === '.' && /\d/.test(text[i + 1] ?? ''))) {
      while (end < text.length && /[\d.]/.test(text[end])) end += 1;
    } else if (NAME_START.test(ch)) {
      while (end < text.length && grammar.part.test(text[end])) end += 1;
      const name = text.slice(i, end);
      CALL.lastIndex = end;
      const kept = isKeyword(name) || CALL.test(text);
      const next = kept ? undefined : grammar.legacy ? renameName(name, to) : to(name);
      out += next ?? name;
      if (!grammar.legacy && text[end] === '-') out += ' ';
      i = end;
      continue;
    }
    out += text.slice(i, end);
    i = end;
  }
  return out;
}

/** Renames ids where a form references them. */
interface Renamer {
  id(id: string): string;
  expression(text: string): string;
  template(text: string): string;
}

/**
 * A renamer from `to`, which gives the new id of an id (undefined: it stays), for
 * expressions written in `grammar`.
 */
function renamer(to: (id: string) => string | undefined, grammar: Grammar): Renamer {
  return {
    id: (id) => to(id) ?? id,
    expression: (text) => renameNames(text, to, grammar),
    template: (text) =>
      text.replace(TEMPLATE, (match, id: string) => {
        const next = to(id);
        // The id is the first name after `{{`, so this leaves filters alone.
        return next === undefined ? match : match.replace(id, next);
      }),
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
 * Renames the element ids of `form` and every reference to them (children, conditions,
 * defaults, expressions, templates), leaving page ids, static values and other text
 * alone.
 */
function renameForm(form: JsonObject, rename: Renamer): void {
  for (const page of list(form.pages)) {
    if (!isObject(page)) continue;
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
}

/** Renames the answer keys of `submission` with `to`, not the answers; true marks a change. */
function renameAnswers(submission: JsonObject, to: (id: string) => string): boolean {
  if (!isObject(submission.values)) return false;
  let changed = false;
  submission.values = Object.fromEntries(
    Object.entries(submission.values).map(([id, value]) => {
      const next = to(id);
      if (next !== id) changed = true;
      return [next, value];
    }),
  );
  return changed;
}

const elementIds = (form: JsonObject): string[] =>
  isObject(form.elements) ? Object.keys(form.elements) : [];

const freshId = (): string => `q_${randomUUID().replaceAll('-', '')}`;

/**
 * The new id of an element id this version rejects: generated ones keep their uuid
 * without its `-`, unless that id is `taken`; every other one gets a fresh uuid.
 */
function validId(id: string, taken: ReadonlySet<string>): string {
  const kept = HYPHENATED_ID.test(id) ? id.replaceAll('-', '') : undefined;
  return kept && !taken.has(kept) ? kept : freshId();
}

/**
 * New ids for the elements of `form` whose ids this version rejects. None of them is an
 * element id of the form or one of `answerKeys`, which may hold answers of deleted elements.
 */
function invalidIds(form: JsonObject, answerKeys: ReadonlySet<string>): Map<string, string> {
  const taken = new Set([...elementIds(form), ...answerKeys]);
  const renames = new Map<string, string>();
  for (const id of elementIds(form)) {
    if (VALID_ID.test(id)) continue;
    const next = validId(id, taken);
    taken.add(next);
    renames.set(id, next);
  }
  return renames;
}

/**
 * The answer keys of the stored submissions of the forms with element ids this version
 * rejects, by form id. Other forms keep their ids, so their submissions are not read.
 */
async function answerKeysByForm(queryRunner: QueryRunner): Promise<Map<string, Set<string>>> {
  const keys = new Map<string, Set<string>>();
  await rewrite(queryRunner, 'forms', (form) => {
    if (typeof form.id === 'string' && elementIds(form).some((id) => !VALID_ID.test(id)))
      keys.set(form.id, new Set());
    return false;
  });
  for (const [formId, formKeys] of keys) {
    await rewriteSubmissions(queryRunner, formId, ({ values }) => {
      if (isObject(values)) for (const key of Object.keys(values)) formKeys.add(key);
      return false;
    });
  }
  return keys;
}

/**
 * Renames the ids of `renames`. In expressions and templates only names are renamed, so
 * ids older versions never read as one (empty, numbers, operators like `*`) stay there.
 */
const idRenamer = (renames: ReadonlyMap<string, string>): Renamer =>
  renamer((id) => renames.get(id), OLD);

/**
 * Renames nothing, but writes expressions of this version for older versions: a `-` right
 * after a name gets a space before it.
 */
const legacyExpressions = renamer(() => undefined, CURRENT);

/**
 * Element ids must be generated ones, `q_` and a uuid without its `-`, so expressions read
 * them as one name (`-` is a minus there, `.` is kept for property access). Generated ids
 * of older versions drop the `-` of their uuid; every other id (bare uuids, hand-written
 * ones like `first-name` or `name`) gets a fresh one. Every reference in the form and the
 * answer keys of its submissions are renamed along with it.
 */
export class CompactElementIds1796432943009 implements MigrationInterface {
  name = 'CompactElementIds1796432943009';

  async up(queryRunner: QueryRunner): Promise<void> {
    const answerKeys = await answerKeysByForm(queryRunner);
    const renamesByForm = new Map<string, Map<string, string>>();
    await rewrite(queryRunner, 'forms', (form) => {
      const keys = typeof form.id === 'string' ? answerKeys.get(form.id) : undefined;
      const renames = invalidIds(form, keys ?? new Set());
      if (renames.size === 0) return false;
      if (typeof form.id === 'string') renamesByForm.set(form.id, renames);
      // Every renamed id is a new one, so the form always changes.
      renameForm(form, idRenamer(renames));
      return true;
    });
    // Only the submissions of renamed forms, one form at a time.
    for (const [formId, renames] of renamesByForm) {
      await rewriteSubmissions(queryRunner, formId, (submission) =>
        renameAnswers(submission, (id) => renames.get(id) ?? id),
      );
    }
  }

  /**
   * Ids stay as they are, older versions read them too; giving them their `-` back would
   * grow every stored submission, maybe past the size of its column. Only expressions
   * change, for older versions' grammar.
   */
  async down(queryRunner: QueryRunner): Promise<void> {
    await rewrite(queryRunner, 'forms', (form) => {
      const before = JSON.stringify(form);
      renameForm(form, legacyExpressions);
      return JSON.stringify(form) !== before;
    });
  }
}
