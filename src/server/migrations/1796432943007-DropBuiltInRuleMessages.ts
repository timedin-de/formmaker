import type { MigrationInterface, QueryRunner } from 'typeorm';
import { isObject, rewriteElements, type JsonObject } from './json-documents.js';

/**
 * The built-in messages (English and German) the builder used to store on every new rule, by
 * rule type. Kept here as they were, since the dictionaries may change.
 */
const BUILT_IN_MESSAGES: Readonly<Record<string, readonly string[]>> = {
  required: ['This field is required', 'Dieses Feld ist erforderlich'],
  email: ['Input must be a valid email.', 'Eingabe muss eine gültige E-Mail-Adresse sein.'],
  minLength: ['Must be at least {detail} characters', 'Muss mindestens {detail} Zeichen lang sein'],
  maxLength: ['Must be at most {detail} characters', 'Darf höchstens {detail} Zeichen lang sein'],
  minCount: ['Must be at least {detail} items', 'Muss mindestens {detail} Elemente enthalten'],
  maxCount: ['Must be at most {detail} items', 'Darf höchstens {detail} Elemente enthalten'],
  min: ['Must be at least {detail}', 'Muss mindestens {detail} sein'],
  max: ['Must be at most {detail}', 'Darf höchstens {detail} sein'],
  between: ['Must be between {detail}', 'Muss zwischen {detail} liegen'],
  pattern: [
    'Does not match the required format ({detail})',
    'Entspricht nicht dem geforderten Format ({detail})',
  ],
  url: ['Enter a valid URL', 'Gültige URL eingeben'],
  phone: ['Enter a valid phone number', 'Gültige Telefonnummer eingeben'],
  integer: ['Enter a whole number', 'Ganze Zahl eingeben'],
  number: ['Enter a number', 'Zahl eingeben'],
  dateMin: ['Must be on or after {detail}', 'Muss am oder nach dem {detail} liegen'],
  dateMax: ['Must be on or before {detail}', 'Muss am oder vor dem {detail} liegen'],
  minFiles: ['Select at least {detail} file(s)', 'Mindestens {detail} Datei(en) auswählen'],
  maxFiles: ['Select at most {detail} file(s)', 'Höchstens {detail} Datei(en) auswählen'],
  fileSizeMaxMb: [
    'Files must be at most {detail} MB',
    'Dateien dürfen höchstens {detail} MB groß sein',
  ],
  fileType: [
    'Unsupported file type. Allowed: {detail}',
    'Nicht unterstützter Dateityp. Erlaubt: {detail}',
  ],
  custom: ['This value is invalid', 'Dieser Wert ist ungültig'],
};

/** The schema's default message, filled in for a rule of any type that had none. */
const SCHEMA_DEFAULTS = ['', 'This value is invalid'];

/** Whether `message` is one the builder or the schema stored for a rule of type `rule`. */
function isBuiltIn(rule: unknown, message: string): boolean {
  const text = message.trim();
  if (SCHEMA_DEFAULTS.includes(text)) return true;
  return (
    typeof rule === 'string' &&
    Object.hasOwn(BUILT_IN_MESSAGES, rule) &&
    BUILT_IN_MESSAGES[rule].includes(text)
  );
}

/** Drops built-in messages from the rules of `element`; true on a change. */
function dropBuiltInMessages(element: JsonObject): boolean {
  if (!Array.isArray(element.validations)) return false;
  let changed = false;
  for (const rule of element.validations) {
    if (!isObject(rule) || typeof rule.message !== 'string') continue;
    if (!isBuiltIn(rule.rule, rule.message)) continue;
    delete rule.message;
    changed = true;
  }
  return changed;
}

/**
 * Rule messages are only the author's own now; the UI shows a built-in message in the
 * respondent's language otherwise. Stored copies of the built-in texts are removed, so
 * those rules follow the language too.
 */
export class DropBuiltInRuleMessages1796432943007 implements MigrationInterface {
  name = 'DropBuiltInRuleMessages1796432943007';

  up(queryRunner: QueryRunner): Promise<void> {
    return rewriteElements(queryRunner, dropBuiltInMessages);
  }

  /** Leaves the forms as they are: a rule without a message was valid before as well. */
  down(): Promise<void> {
    return Promise.resolve();
  }
}
