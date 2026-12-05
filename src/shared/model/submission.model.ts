import type { ElementId, FormId } from './ids';
import type { FieldValue } from './values.model';

export interface SubmissionCreate {
  formId: FormId;
  durationMs: number;
  values: Record<ElementId, FieldValue>;
}

export interface Submission {
  id: string;
  formId: FormId;
  submittedAt: string;
  durationMs: number;
  values: Record<ElementId, FieldValue>;
}
