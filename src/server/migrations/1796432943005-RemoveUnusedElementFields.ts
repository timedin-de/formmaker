import crypto from 'node:crypto';
import type { MigrationInterface, QueryRunner } from 'typeorm';
import { isObject, rewriteElements, type JsonObject } from './json-documents.js';

const DATE_TIME_TYPES = new Set(['date', 'time', 'dateTime']);

/**
 * Turns a file question's `accept` into a "File type" rule, which is what checks the
 * types (unless the question has one already), and drops it.
 */
function moveAcceptToRule(element: JsonObject): boolean {
  if (!('accept' in element)) return false;
  const accept = typeof element.accept === 'string' ? element.accept.trim() : '';
  delete element.accept;
  const rules = Array.isArray(element.validations) ? element.validations : [];
  const hasRule = rules.some((rule) => isObject(rule) && rule.rule === 'fileType');
  if (accept && !hasRule) {
    element.validations = [...rules, { id: crypto.randomUUID(), rule: 'fileType', accept }];
  }
  return true;
}

/**
 * Removes element fields that did nothing: `decimals` of numbers, `accept` of files
 * (moved to a "File type" rule) and `placeholder` of date and time questions, which
 * the browser's pickers ignore.
 */
export class RemoveUnusedElementFields1796432943005 implements MigrationInterface {
  name = 'RemoveUnusedElementFields1796432943005';

  async up(queryRunner: QueryRunner): Promise<void> {
    await rewriteElements(queryRunner, (element) => {
      if (element.type === 'number' && 'decimals' in element) {
        delete element.decimals;
        return true;
      }
      if (element.type === 'file') return moveAcceptToRule(element);
      if (typeof element.type === 'string' && DATE_TIME_TYPES.has(element.type)) {
        if (!('placeholder' in element)) return false;
        delete element.placeholder;
        return true;
      }
      return false;
    });
  }

  /** Gives date and time questions their empty placeholder again; the rest was optional. */
  async down(queryRunner: QueryRunner): Promise<void> {
    await rewriteElements(queryRunner, (element) => {
      const dateTime = typeof element.type === 'string' && DATE_TIME_TYPES.has(element.type);
      if (!dateTime || 'placeholder' in element) return false;
      element.placeholder = '';
      return true;
    });
  }
}
