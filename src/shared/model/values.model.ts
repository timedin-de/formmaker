import type { ElementId } from './ids';

interface FileInfo {
  name: string;
  size: number;
  mimeType: string;
}

/** A file as it is uploaded, with its content. */
export interface FileValue extends FileInfo {
  /** Base64 data URL of the content. */
  dataUrl: string;
}

/** A file of a stored submission; its content is loaded separately by `id`. */
export interface StoredFileValue extends FileInfo {
  id: string;
}

export interface SignatureValue {
  /** PNG data URL of the captured signature. */
  dataUrl: string;
  width: number;
  height: number;
  mimeType: 'image/png';
}

export type DateValue = string; // ISO yyyy-MM-dd
export type TimeValue = string; // HH:mm[:ss]

/** The safe value set a single field may hold. No arbitrary objects. */
export type FieldValue = string | number | boolean | string[] | FileValue[] | SignatureValue | null;

/** An answer of a stored submission: like `FieldValue`, but files are without their content. */
export type StoredFieldValue = Exclude<FieldValue, FileValue[]> | StoredFileValue[];

/** Whether an answer is a non-empty list of files. */
export function isStoredFiles(value: StoredFieldValue | undefined): value is StoredFileValue[] {
  return Array.isArray(value) && typeof value[0] === 'object';
}

export type ValuesMap = Readonly<Record<ElementId, FieldValue>>;

export type Primitive = string | number | boolean | null;

export function toPrimitive(value: FieldValue): Primitive {
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'object' && value !== null) return '[attachment]';
  return value as Primitive;
}

/** Values whose array/object payload is thin — safe to spread into stores & events. */
export function isSimpleValue(value: FieldValue): boolean {
  return value === null || typeof value !== 'object';
}
