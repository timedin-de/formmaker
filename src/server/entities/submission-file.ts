import { EntitySchema } from 'typeorm';
import type { SubmissionEntityModel } from './form';

/** An uploaded file of a submission, whose document holds only its id, name, size and type. */
export interface SubmissionFileEntityModel {
  id: string;
  submissionId: string;
  formId: string;
  name: string;
  mimeType: string;
  size: number;
  data: Buffer;
  submission?: SubmissionEntityModel;
}

export const SubmissionFileEntity = new EntitySchema<SubmissionFileEntityModel>({
  name: 'SubmissionFile',
  tableName: 'submission_file',
  columns: {
    id: { type: String, primary: true },
    submissionId: { name: 'submission_id', type: String },
    formId: { name: 'form_id', type: String },
    name: { type: 'text' },
    mimeType: { name: 'mime_type', type: 'text' },
    size: { type: Number },
    // A MySQL `blob` holds only 64 KB, and SQLite knows no `longblob`.
    data: {
      type: process.env.DATABASE_PROVIDER?.toLowerCase() === 'mysql' ? 'longblob' : 'blob',
    },
  },
  indices: [{ columns: ['submissionId'] }],
  relations: {
    submission: {
      type: 'many-to-one',
      target: 'Submission',
      joinColumn: { name: 'submission_id' },
      onDelete: 'CASCADE',
    },
  },
});
