import { type DataSource, type EntityManager, In } from 'typeorm';
import { dict } from '../../shared/helper.js';
import { uuid } from '../../shared/model/ids.js';
import type { FieldValue, FileValue, StoredFieldValue } from '../../shared/model/values.model.js';
import { SubmissionFileEntity } from '../entities/submission-file.js';

/** An uploaded file, taken out of the answers of its submission. */
export interface SubmissionFile {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  data: Buffer;
}

/** Where a submission's files belong. */
export interface SubmissionRef {
  formId: string;
  submissionId: string;
}

/**
 * Where the content of uploaded files is kept. Saving and removing get the transaction that
 * writes or deletes the submissions.
 */
export interface FileStore {
  save(em: EntityManager, submission: SubmissionRef, files: SubmissionFile[]): Promise<void>;
  /** The file, or null when that submission of that form has none with this id. */
  load(submission: SubmissionRef, fileId: string): Promise<SubmissionFile | null>;
  /** Removes the files of all submissions of the forms, or of one submission. */
  remove(em: EntityManager, of: { formIds: string[] } | SubmissionRef): Promise<void>;
}

/** Keeps files in the table `submission_file` of the database. */
export class DatabaseFileStore implements FileStore {
  constructor(private readonly source: DataSource) {}

  async save(
    em: EntityManager,
    { formId, submissionId }: SubmissionRef,
    files: SubmissionFile[],
  ): Promise<void> {
    // One by one: MySQL limits the size of a statement.
    for (const file of files) {
      await em.getRepository(SubmissionFileEntity).insert({ ...file, formId, submissionId });
    }
  }

  load({ formId, submissionId }: SubmissionRef, fileId: string): Promise<SubmissionFile | null> {
    return this.source
      .getRepository(SubmissionFileEntity)
      .findOneBy({ id: fileId, formId, submissionId });
  }

  async remove(em: EntityManager, of: { formIds: string[] } | SubmissionRef): Promise<void> {
    const where = 'formIds' in of ? { formId: In(of.formIds) } : { ...of };
    await em.getRepository(SubmissionFileEntity).delete(where);
  }
}

/**
 * Splits answers into what the submission document stores and the content of their files. The
 * stored size is that of the content, whatever the client reported.
 */
export function extractFiles(answers: Readonly<Record<string, FieldValue>>): {
  values: Record<string, StoredFieldValue>;
  files: SubmissionFile[];
} {
  const values = dict<StoredFieldValue>();
  const files: SubmissionFile[] = [];
  for (const [id, answer] of Object.entries(answers)) {
    if (!isFiles(answer)) {
      values[id] = answer;
      continue;
    }
    values[id] = answer.map(({ name, mimeType, dataUrl }) => {
      // Just `data:`, without a comma, is an empty file.
      const comma = dataUrl.indexOf(',');
      const data = Buffer.from(comma < 0 ? '' : dataUrl.slice(comma + 1), 'base64');
      const info = { id: uuid(), name, mimeType, size: data.length };
      files.push({ ...info, data });
      return info;
    });
  }
  return { values, files };
}

function isFiles(value: FieldValue): value is FileValue[] {
  return Array.isArray(value) && typeof value[0] === 'object';
}
