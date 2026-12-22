import { randomUUID } from 'node:crypto';
import {
  Table,
  TableForeignKey,
  TableIndex,
  type MigrationInterface,
  type QueryRunner,
} from 'typeorm';
import { isObject, parse, type JsonObject } from './json-documents.js';

interface SubmissionRow {
  id: string;
  form_id: string;
  document: string;
}

/** Runs `change` on every stored submission, one at a time: each may hold many MB of files. */
async function eachSubmission(
  queryRunner: QueryRunner,
  change: (row: SubmissionRow, document: JsonObject) => Promise<boolean>,
): Promise<void> {
  let after = '';
  for (;;) {
    const [row]: SubmissionRow[] = await queryRunner.query(
      `SELECT id, form_id, document FROM submissions WHERE id > ? ORDER BY id LIMIT 1`,
      [after],
    );
    if (!row) return;
    after = row.id;
    const document = parse(row.document);
    if (!document || !(await change(row, document))) continue;
    await queryRunner.query(`UPDATE submissions SET document = ? WHERE id = ?`, [
      JSON.stringify(document),
      row.id,
    ]);
  }
}

/** The files in the answers of `document` for which `is` holds. */
function filesOf(document: JsonObject, is: (file: JsonObject) => boolean): JsonObject[] {
  if (!isObject(document.values)) return [];
  return Object.values(document.values)
    .filter(Array.isArray)
    .flat()
    .filter((item: unknown): item is JsonObject => isObject(item) && is(item));
}

/**
 * The content of a data URL. Older versions accepted any of them, not only base64 ones, and
 * files without one, which had no content.
 */
function contentOf(dataUrl: unknown): Buffer {
  if (typeof dataUrl !== 'string') return Buffer.alloc(0);
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return Buffer.alloc(0);
  const content = dataUrl.slice(comma + 1);
  if (/;base64$/i.test(dataUrl.slice(0, comma))) return Buffer.from(content, 'base64');
  try {
    return Buffer.from(decodeURIComponent(content));
  } catch {
    return Buffer.from(content);
  }
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * Uploaded files move from the submission documents, where they were data URLs, to a table of
 * their own. The documents keep the id, name, size and type of each file. Signatures are small
 * and stay.
 *
 * MySQL commits when a table is created, so a migration that failed halfway may run again on
 * what it left: an existing table is kept, and files of a submission not yet rewritten are
 * replaced.
 */
export class StoreSubmissionFiles1796432943011 implements MigrationInterface {
  name = 'StoreSubmissionFiles1796432943011';

  async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('submission_file'))) {
      const mysql = queryRunner.dataSource.options.type === 'mysql';
      await queryRunner.createTable(
        new Table({
          name: 'submission_file',
          columns: [
            { name: 'id', type: 'varchar', isPrimary: true },
            { name: 'submission_id', type: 'varchar' },
            { name: 'form_id', type: 'varchar' },
            { name: 'name', type: 'text' },
            { name: 'mime_type', type: 'text' },
            { name: 'size', type: 'integer' },
            // A MySQL `blob` holds only 64 KB.
            { name: 'data', type: mysql ? 'longblob' : 'blob' },
          ],
          indices: [
            new TableIndex({
              name: 'IDX_6251e0e8519e5fc04dfb430abe',
              columnNames: ['submission_id'],
            }),
          ],
          foreignKeys: [
            new TableForeignKey({
              name: 'FK_6251e0e8519e5fc04dfb430abe8',
              columnNames: ['submission_id'],
              referencedTableName: 'submissions',
              referencedColumnNames: ['id'],
              onDelete: 'CASCADE',
            }),
          ],
        }),
      );
    }

    await eachSubmission(queryRunner, async (row, document) => {
      const files = filesOf(document, (file) => !('id' in file));
      if (files.length === 0) return false;
      await queryRunner.query(`DELETE FROM submission_file WHERE submission_id = ?`, [row.id]);
      for (const file of files) {
        const data = contentOf(file.dataUrl);
        file.id = randomUUID();
        file.size = data.length;
        delete file.dataUrl;
        await queryRunner.query(
          `INSERT INTO submission_file (id, submission_id, form_id, name, mime_type, size, data) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [file.id, row.id, row.form_id, text(file.name), text(file.mimeType), data.length, data],
        );
      }
      return true;
    });
  }

  /** Puts the files back into the documents. */
  async down(queryRunner: QueryRunner): Promise<void> {
    await eachSubmission(queryRunner, async (_row, document) => {
      const files = filesOf(document, (file) => 'id' in file);
      for (const file of files) {
        const [stored]: { data: Buffer }[] = await queryRunner.query(
          `SELECT data FROM submission_file WHERE id = ?`,
          [file.id],
        );
        const type = text(file.mimeType) || 'application/octet-stream';
        if (stored) file.dataUrl = `data:${type};base64,${stored.data.toString('base64')}`;
        delete file.id;
      }
      return files.length > 0;
    });
    await queryRunner.dropTable('submission_file');
  }
}
