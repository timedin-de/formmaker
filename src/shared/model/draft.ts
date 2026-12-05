import type { ValuesMap } from './values.model';

export interface SavedDraft {
  savedAt: number;
  values: ValuesMap;
}
