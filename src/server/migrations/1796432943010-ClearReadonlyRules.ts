import type { MigrationInterface, QueryRunner } from 'typeorm';
import { rewriteElements, type JsonObject } from './json-documents.js';

/** Clears `required` and validation rules on a readonly question; true on a change. */
function clearReadonlyRules(element: JsonObject): boolean {
  if (element.readonly !== true) return false;
  if (
    element.required === false &&
    Array.isArray(element.validations) &&
    element.validations.length === 0
  ) {
    return false;
  }
  element.required = false;
  element.validations = [];
  return true;
}

/**
 * A readonly question cannot be required and cannot have validation rules. Older
 * versions could store that combination; clear both so those forms are valid again.
 */
export class ClearReadonlyRules1796432943010 implements MigrationInterface {
  name = 'ClearReadonlyRules1796432943010';

  up(queryRunner: QueryRunner): Promise<void> {
    return rewriteElements(queryRunner, clearReadonlyRules);
  }

  /** Leaves the forms as they are: a readonly question without rules is valid before this migration too. */
  down(): Promise<void> {
    return Promise.resolve();
  }
}
