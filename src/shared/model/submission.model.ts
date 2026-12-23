import type { ElementId, FormId } from './ids';
import type { Lang } from './lang';
import type { FieldValue, StoredFieldValue } from './values.model';

export interface SubmissionCreate {
  formId: FormId;
  durationMs: number;
  values: Record<ElementId, FieldValue>;
  clientData?: ClientData;
}

/**
 * Facts the client reports about the respondent, as given, unverified. For now only how
 * readonly answers were shown, which the server computes again; not stored yet.
 */
export interface ClientData {
  /** UI language, of copies into text questions. */
  lang?: Lang;
  /** IANA time zone, such as `Europe/Berlin`, of date-time defaults like `now()`. */
  timeZone?: string;
}

export interface Submission {
  id: string;
  formId: FormId;
  submittedAt: string;
  durationMs: number;
  values: Record<ElementId, StoredFieldValue>;
}

/** Some of a form's submissions, newest first. */
export interface SubmissionsPage {
  items: Submission[];
  /** The `cursor` of the following page; absent on the last one. */
  next?: string;
  /** How many submissions the form has on all pages. */
  total: number;
}
