import {
  elementId,
  LONG_TEXT_MAX,
  MAX_TEXT_ROWS,
  SCALE_LABEL_MAX,
  SHORT_TEXT_MAX,
  TITLE_MAX,
  UNIT_MAX,
} from '@shared/model';
import { describe, expect, it } from 'vitest';
import { updateElementSchema } from './elements';
import {
  createElementSchema,
  createPageSchema,
  formDefinitionSchema,
  importFormSchema,
} from './form';
import { updateValidationRuleSchema } from './validations';

const ID = elementId('q');
const NOW = '2026-01-01T00:00:00.000Z';

type Fields = Record<string, unknown>;

/** A form file with one element, the given attributes merged in. */
const file = (element: Fields = {}, page: Fields = {}, form: Fields = {}) => ({
  id: 'f1',
  name: 'Form',
  schemaVersion: 2,
  createdAt: NOW,
  updatedAt: NOW,
  pages: [{ id: 'p1', title: 'Page', children: [ID], ...page }],
  elements: { [ID]: { id: ID, type: 'text', label: 'Q', ...element } },
  ...form,
});

/** The paths of everything import rejects in `form`. */
const rejected = (form: unknown) =>
  (importFormSchema.safeParse(form).error?.issues ?? []).map((issue) => issue.path);

const unit = 'x'.repeat(UNIT_MAX);
const scaleLabel = 'x'.repeat(SCALE_LABEL_MAX);
const title = 'x'.repeat(TITLE_MAX);
const short = 'x'.repeat(SHORT_TEXT_MAX);
const long = 'x'.repeat(LONG_TEXT_MAX);

describe('limits of imported forms', () => {
  it.each(['createdAt', 'updatedAt'])('takes only an ISO date-time as %s', (field) => {
    expect(rejected(file())).toEqual([]);
    for (const value of ['whatever', '', '2026-01-01', '2026-13-01T00:00:00.000Z']) {
      expect(rejected(file({}, {}, { [field]: value }))).toEqual([[field]]);
    }
  });

  it('limits the texts of the form and its pages', () => {
    expect(rejected(file({}, { title, subtitle: long }, { name: title }))).toEqual([]);
    expect(rejected(file({}, {}, { name: `${title}x` }))).toEqual([['name']]);
    expect(rejected(file({}, { title: `${title}x` }))).toEqual([['pages', 0, 'title']]);
    expect(rejected(file({}, { subtitle: `${long}x` }))).toEqual([['pages', 0, 'subtitle']]);
  });

  const scale = { type: 'scale', min: 1, max: 5, step: 1, minLabel: '', maxLabel: '' };
  it.each([
    ['label', {}, short],
    ['description', {}, long],
    ['placeholder', {}, short],
    ['unit', { type: 'number' }, unit],
    ['minLabel', scale, scaleLabel],
    ['maxLabel', scale, scaleLabel],
  ])('limits the %s of an element as PATCH does', (field, base, longest) => {
    const tooLong = `${longest}x`;
    expect(rejected(file({ ...base, [field]: longest }))).toEqual([]);
    expect(rejected(file({ ...base, [field]: tooLong }))).toEqual([['elements', ID, field]]);
    expect(updateElementSchema.safeParse({ [field]: longest }).success).toBe(true);
    expect(updateElementSchema.safeParse({ [field]: tooLong }).success).toBe(false);
  });

  it('limits a default expression as PATCH does', () => {
    const defaultValue = { kind: 'expression', expression: `'${long}'` };
    const path = ['defaultValue', 'expression'];
    expect(rejected(file({ defaultValue }))).toEqual([['elements', ID, ...path]]);
    expect(updateElementSchema.safeParse({ defaultValue }).error?.issues[0].path).toEqual(path);
  });

  it.each([
    ['message', 'custom', short],
    ['pattern', 'pattern', long],
    ['expression', 'custom', long],
    ['accept', 'fileType', short],
  ])('limits the %s of a rule as PATCH does', (field, rule, longest) => {
    const withRule = (value: string) =>
      file({ type: 'file', validations: [{ id: 'r1', rule, [field]: value }] });
    const tooLong = `${longest}x`;
    expect(rejected(withRule(longest))).toEqual([]);
    expect(rejected(withRule(tooLong))).toEqual([['elements', ID, 'validations', 0, field]]);
    expect(updateValidationRuleSchema.safeParse({ [field]: longest }).success).toBe(true);
    expect(updateValidationRuleSchema.safeParse({ [field]: tooLong }).success).toBe(false);
  });

  it.each([
    ['rows', 'longText', [1, MAX_TEXT_ROWS], [0, -1, 1.5, MAX_TEXT_ROWS + 1]],
    ['step', 'number', [0.01, 5], [0, -1]],
  ])('checks the range of %s as PATCH does', (field, type, valid, invalid) => {
    for (const value of valid) {
      expect(rejected(file({ type, [field]: value }))).toEqual([]);
      expect(updateElementSchema.safeParse({ [field]: value }).success).toBe(true);
    }
    for (const value of invalid) {
      expect(rejected(file({ type, [field]: value }))).toEqual([['elements', ID, field]]);
      expect(updateElementSchema.safeParse({ [field]: value }).success).toBe(false);
    }
  });

  it('limits option labels and rejects option ids that repeat', () => {
    const choice = (...options: Fields[]) => file({ type: 'choice', options });
    expect(rejected(choice({ id: 'a', label: short }, { id: 'b', label: 'B' }))).toEqual([]);
    expect(rejected(choice({ id: 'a', label: `${short}x` }))).toEqual([
      ['elements', ID, 'options', 0, 'label'],
    ]);
    expect(rejected(choice({ id: 'a', label: 'A' }, { id: 'a', label: 'B' }))).toEqual([
      ['elements', ID, 'options', 1, 'id'],
    ]);
  });

  it('rejects rule ids that repeat inside an element', () => {
    const rule = { id: 'r1', rule: 'custom' };
    expect(rejected(file({ validations: [rule, { ...rule, id: 'r2' }] }))).toEqual([]);
    expect(rejected(file({ validations: [rule, rule] }))).toEqual([
      ['elements', ID, 'validations', 1, 'id'],
    ]);
  });
});

describe('limits outside of import', () => {
  it('limits the texts of new pages and elements', () => {
    expect(createPageSchema.safeParse({ title }).success).toBe(true);
    expect(createPageSchema.safeParse({ title: `${title}x` }).success).toBe(false);
    const element = { type: 'text', parentId: 'p1' };
    expect(createElementSchema.safeParse({ ...element, label: short }).success).toBe(true);
    expect(createElementSchema.safeParse({ ...element, label: `${short}x` }).success).toBe(false);
  });

  it('still loads stored forms that exceed the limits', () => {
    const stored = file(
      { type: 'longText', label: `${short}x`, rows: 0 },
      {},
      { createdAt: 'whatever' },
    );
    expect(formDefinitionSchema.safeParse(stored).error).toBeUndefined();
  });
});
