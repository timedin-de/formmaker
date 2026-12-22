import { QUESTION_TYPES, type QuestionType } from '@shared/model';
import { describe, expect, it } from 'vitest';
import { elementDefinitionSchema } from './elements';

const question = (type: QuestionType, extra: Record<string, unknown> = {}) => {
  const base: Record<string, unknown> = { id: 'q_1', type, label: 'Q', ...extra };
  if (type === 'choice' || type === 'dropdown' || type === 'multiChoice') {
    base['options'] = [{ id: 'o1', label: 'One' }];
  }
  if (type === 'scale') {
    Object.assign(base, { min: 1, max: 5, step: 1, minLabel: 'Low', maxLabel: 'High' });
  }
  return base;
};

const parse = (type: QuestionType, extra: Record<string, unknown> = {}) =>
  elementDefinitionSchema.safeParse(question(type, extra));

const rule = { id: 'r1', rule: 'minLength', value: 3 };

describe('readonly questions in the element schema', () => {
  it.each(QUESTION_TYPES)('accepts a readonly %s question without rules', (type) => {
    expect(parse(type, { readonly: true }).success).toBe(true);
  });

  it.each(QUESTION_TYPES)('rejects a readonly %s question that is required', (type) => {
    const result = parse(type, { readonly: true, required: true });
    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: ['required'],
          message: 'a readonly question cannot be required',
        }),
      ]),
    );
  });

  it.each(QUESTION_TYPES)('rejects a readonly %s question with validation rules', (type) => {
    const result = parse(type, { readonly: true, validations: [rule] });
    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: ['validations'],
          message: 'a readonly question cannot have validation rules',
        }),
      ]),
    );
  });

  it.each(QUESTION_TYPES)(
    'keeps required and rules on a %s question that is not readonly',
    (type) => {
      expect(parse(type, { required: true, validations: [rule] }).success).toBe(true);
      expect(parse(type, { readonly: false, required: true, validations: [rule] }).success).toBe(
        true,
      );
    },
  );
});
