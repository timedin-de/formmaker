import type { MigrationInterface, QueryRunner } from 'typeorm';
import { isObject, rewrite, type JsonObject } from './json-documents.js';

/** The settings every form had to carry before they were removed. */
const OLD_SETTINGS = { showProgress: true, allowBack: true, navigation: 'auto' };

/** Deletes `fields` from `document`; true when one was there. */
function drop(document: JsonObject, fields: string[]): boolean {
  let changed = false;
  for (const field of fields) {
    if (!(field in document)) continue;
    delete document[field];
    changed = true;
  }
  return changed;
}

/**
 * Removes the form fields nothing uses: `settings` (the runner always uses its defaults),
 * `description` (only shown on the form list, not editable) and `version` (always 1), and
 * the `formVersion` of every submission.
 */
export class RemoveUnusedFormFields1796432943004 implements MigrationInterface {
  name = 'RemoveUnusedFormFields1796432943004';

  async up(queryRunner: QueryRunner): Promise<void> {
    await rewrite(queryRunner, 'forms', (form) =>
      drop(form, ['settings', 'description', 'version']),
    );
    await rewrite(queryRunner, 'submissions', (submission) => drop(submission, ['formVersion']));
  }

  /** Gives every form and submission the values new ones used to start with. */
  async down(queryRunner: QueryRunner): Promise<void> {
    await rewrite(queryRunner, 'forms', (form) => {
      if (isObject(form.settings) && typeof form.version === 'number') return false;
      form.settings = isObject(form.settings) ? form.settings : { ...OLD_SETTINGS };
      form.version = typeof form.version === 'number' ? form.version : 1;
      form.description = typeof form.description === 'string' ? form.description : '';
      return true;
    });
    await rewrite(queryRunner, 'submissions', (submission) => {
      if (typeof submission.formVersion === 'number') return false;
      submission.formVersion = 1;
      return true;
    });
  }
}
