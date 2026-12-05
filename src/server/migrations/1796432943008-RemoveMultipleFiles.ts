import crypto from 'node:crypto';
import type { MigrationInterface, QueryRunner } from 'typeorm';
import { isObject, rewriteElements, type JsonObject } from './json-documents.js';

/** Rewrites every file question of every stored form with `change`; true from it marks a change. */
function rewriteFileQuestions(
  queryRunner: QueryRunner,
  change: (element: JsonObject, rules: unknown[]) => boolean,
): Promise<void> {
  return rewriteElements(
    queryRunner,
    (element) =>
      element.type === 'file' &&
      change(element, Array.isArray(element.validations) ? element.validations : []),
  );
}

const maxFilesRule = (rules: unknown[]): JsonObject | undefined =>
  rules.find((rule): rule is JsonObject => isObject(rule) && rule.rule === 'maxFiles');

/**
 * A file question's `multiple` flag is replaced by its "Max files" rule. A question
 * without `multiple: true` took one file, so it gets (or keeps) a limit of 1.
 */
export class RemoveMultipleFiles1796432943008 implements MigrationInterface {
  name = 'RemoveMultipleFiles1796432943008';

  async up(queryRunner: QueryRunner): Promise<void> {
    await rewriteFileQuestions(queryRunner, (element, rules) => {
      const multiple = element.multiple === true;
      delete element.multiple;
      if (multiple) return true;
      const rule = maxFilesRule(rules);
      if (rule) rule.value = 1;
      else
        element.validations = [...rules, { id: crypto.randomUUID(), rule: 'maxFiles', value: 1 }];
      return true;
    });
  }

  /** Allows several files unless the "Max files" rule is 1; the rules stay. */
  async down(queryRunner: QueryRunner): Promise<void> {
    await rewriteFileQuestions(queryRunner, (element, rules) => {
      element.multiple = Number(maxFilesRule(rules)?.value) !== 1;
      return true;
    });
  }
}
