import type { QueryRunner } from 'typeorm';

/**
 * Plumbing for migrations that rewrite the JSON documents of forms and submissions. It
 * knows nothing about the schema, so migrations can share it without depending on the
 * current model.
 */

export type JsonObject = Record<string, unknown>;

export function isObject(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** A stored document, or null when it is no JSON object. */
export function parse(document: string): JsonObject | null {
  try {
    const parsed: unknown = JSON.parse(document);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Rewrites every stored document of `table` with `change`; true from it marks a change.
 * Unparsable documents and the ones it leaves alone stay as they are.
 */
export async function rewrite(
  queryRunner: QueryRunner,
  table: 'forms' | 'submissions',
  change: (document: JsonObject) => boolean,
): Promise<void> {
  await rewriteRows(queryRunner, table, '', [], change);
}

/** Like `rewrite`, for the stored submissions of one form only. */
export async function rewriteSubmissions(
  queryRunner: QueryRunner,
  formId: string,
  change: (document: JsonObject) => boolean,
): Promise<void> {
  await rewriteRows(queryRunner, 'submissions', 'form_id = ? AND', [formId], change);
}

/** Rows read at a time: submissions may hold files, so a whole table may not fit in memory. */
const BATCH_SIZE = 100;

/** Rewrites the rows of `table` matching `where` (empty or ending in `AND`), a batch at a time. */
async function rewriteRows(
  queryRunner: QueryRunner,
  table: 'forms' | 'submissions',
  where: string,
  params: unknown[],
  change: (document: JsonObject) => boolean,
): Promise<void> {
  // Paged by id, so rows a batch rewrites are not read again.
  let after = '';
  for (;;) {
    const rows: { id: string; document: string }[] = await queryRunner.query(
      `SELECT id, document FROM ${table} WHERE ${where} id > ? ORDER BY id LIMIT ${BATCH_SIZE}`,
      [...params, after],
    );
    for (const row of rows) {
      const document = parse(row.document);
      if (!document || !change(document)) continue;
      await queryRunner.query(`UPDATE ${table} SET document = ? WHERE id = ?`, [
        JSON.stringify(document),
        row.id,
      ]);
    }
    if (rows.length < BATCH_SIZE) return;
    after = rows[rows.length - 1].id;
  }
}

/** Rewrites every element of every stored form with `change`; true from it marks a change. */
export function rewriteElements(
  queryRunner: QueryRunner,
  change: (element: JsonObject) => boolean,
): Promise<void> {
  return rewrite(queryRunner, 'forms', (form) => {
    if (!isObject(form.elements)) return false;
    let changed = false;
    for (const element of Object.values(form.elements)) {
      if (isObject(element) && change(element)) changed = true;
    }
    return changed;
  });
}
