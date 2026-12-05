import type { MigrationInterface, QueryRunner } from 'typeorm';
import { isObject, rewriteElements, type JsonObject } from './json-documents.js';

/** Marks a question with a `required` rule as required and drops the rule; true on a change. */
function mergeRequiredRule(element: JsonObject): boolean {
  if (!Array.isArray(element.validations)) return false;
  const rules = element.validations.filter((rule) => !isObject(rule) || rule.rule !== 'required');
  if (rules.length === element.validations.length) return false;
  element.validations = rules;
  element.required = true;
  return true;
}

/**
 * A question is required through its "Required" flag only: the `required` validation rule
 * did the same, so every question with one becomes required and loses the rule (and its
 * custom message).
 */
export class MergeRequiredRule1796432943006 implements MigrationInterface {
  name = 'MergeRequiredRule1796432943006';

  up(queryRunner: QueryRunner): Promise<void> {
    return rewriteElements(queryRunner, mergeRequiredRule);
  }

  /** Leaves the forms as they are: the required flag is valid before this migration too. */
  down(): Promise<void> {
    return Promise.resolve();
  }
}
