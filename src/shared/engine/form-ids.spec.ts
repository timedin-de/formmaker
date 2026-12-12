import type {
  ChoiceElement,
  FormDefinition,
  GroupElement,
  LongTextElement,
  NumberElement,
  TextElement,
} from '@shared/model';
import { importFormSchema } from '@shared/schemas';
import { describe, expect, it } from 'vitest';
import { regenerateIds } from './form-ids';

/** A form as an author or an LLM might write it by hand, with readable ids. */
function handWrittenForm(): FormDefinition {
  return importFormSchema.parse({
    id: 'my-form',
    schemaVersion: 2,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    pages: [
      { id: 'intro', title: 'Intro', children: ['age', 'details'] },
      {
        id: 'more',
        title: 'More',
        enabledWhen: {
          logic: 'all',
          conditions: [
            { fieldId: 'age', operator: 'gte', operand: { kind: 'literal', value: 18 } },
          ],
          groups: [],
        },
        children: ['bio'],
      },
    ],
    elements: {
      age: {
        id: 'age',
        type: 'number',
        label: 'Age',
        required: true,
        readonly: false,
        defaultValue: null,
        validations: [
          {
            id: 'adult',
            rule: 'custom',
            expression: "age >= 18 or msg('age')",
            message: 'Sorry, {{age}} is too young',
          },
        ],
      },
      details: {
        id: 'details',
        type: 'group',
        label: 'Details',
        children: ['name', 'color'],
        collapsible: false,
        defaultValue: null,
      },
      name: {
        id: 'name',
        type: 'text',
        label: 'Name at {{ age | number:0 }}',
        description: 'Shown as {{name}}',
        placeholder: '{{age}} years',
        required: false,
        readonly: false,
        validations: [],
        defaultValue: { kind: 'expression', expression: "concat('age: ', age)" },
      },
      color: {
        id: 'color',
        type: 'choice',
        label: 'Color',
        required: false,
        readonly: false,
        validations: [],
        options: [{ id: 'red', label: 'Red like {{name}}' }],
        defaultValue: { kind: 'static', value: 'red' },
      },
      bio: {
        id: 'bio',
        type: 'longText',
        label: 'Bio',
        required: false,
        readonly: false,
        validations: [],
        defaultValue: { kind: 'fromField', fieldId: 'name' },
        enabledWhen: {
          logic: 'any',
          conditions: [
            { fieldId: 'color', operator: 'eq', operand: { kind: 'literal', value: 'red' } },
          ],
          groups: [
            {
              logic: 'all',
              conditions: [
                {
                  fieldId: 'age',
                  operator: 'between',
                  operand: { kind: 'field', fieldId: 'name' },
                  operandTo: { kind: 'field', fieldId: 'age' },
                },
              ],
              groups: [],
            },
          ],
        },
      },
    },
  });
}

describe('regenerateIds', () => {
  it('gives every element and page a fresh generated id', () => {
    const form = regenerateIds(handWrittenForm());

    const ids = Object.keys(form.elements);
    expect(ids).toHaveLength(5);
    for (const id of ids) {
      expect(id).toMatch(/^q_/);
      expect(form.elements[id].id).toBe(id);
    }
    expect(form.pages.map((p) => p.id)).toEqual([
      expect.stringMatching(/^page_/),
      expect.stringMatching(/^page_/),
    ]);
  });

  it('points children, conditions, defaults, expressions and pipes at the new ids', () => {
    const form = regenerateIds(handWrittenForm());
    const [intro, more] = form.pages;
    const [ageId, detailsId] = intro.children;
    const details = form.elements[detailsId] as GroupElement;
    const [nameId, colorId] = details.children;
    const [bioId] = more.children;
    const age = form.elements[ageId] as NumberElement;
    const name = form.elements[nameId] as TextElement;
    const color = form.elements[colorId] as ChoiceElement;
    const bio = form.elements[bioId] as LongTextElement;

    expect([age.label, details.label, name.label, color.label, bio.label]).toEqual([
      'Age',
      'Details',
      `Name at {{ ${ageId} | number:0 }}`,
      'Color',
      'Bio',
    ]);
    expect(more.enabledWhen?.conditions[0].fieldId).toBe(ageId);

    expect(age.validations[0]).toMatchObject({
      id: 'adult',
      expression: `${ageId} >= 18 or msg('age')`,
      message: `Sorry, {{${ageId}}} is too young`,
    });
    expect(name.description).toBe(`Shown as {{${nameId}}}`);
    expect(name.placeholder).toBe(`{{${ageId}}} years`);
    expect(name.defaultValue).toEqual({
      kind: 'expression',
      expression: `concat('age: ', ${ageId})`,
    });

    // Option labels are not piped, so they keep their text.
    expect(color.options).toEqual([{ id: 'red', label: 'Red like {{name}}' }]);
    expect(color.defaultValue).toEqual({ kind: 'static', value: 'red' });

    expect(bio.defaultValue).toEqual({ kind: 'fromField', fieldId: nameId });
    expect(bio.enabledWhen).toEqual({
      logic: 'any',
      conditions: [
        { fieldId: colorId, operator: 'eq', operand: { kind: 'literal', value: 'red' } },
      ],
      groups: [
        {
          logic: 'all',
          conditions: [
            {
              fieldId: ageId,
              operator: 'between',
              operand: { kind: 'field', fieldId: nameId },
              operandTo: { kind: 'field', fieldId: ageId },
            },
          ],
          groups: [],
        },
      ],
    });
  });

  it('accepts ids an expression cannot name and still renames their structural references', () => {
    const input = handWrittenForm();
    const age = input.elements['age'];
    delete input.elements['age'];
    input.elements['true'] = { ...age, id: 'true' };
    input.pages[0].children[0] = 'true';
    input.pages[1].enabledWhen!.conditions[0].fieldId = 'true';
    (input.elements['true'] as NumberElement).validations[0].expression = 'true';

    const form = regenerateIds(input);

    const newId = form.pages[0].children[0];
    expect(newId).toMatch(/^q_/);
    expect(form.pages[1].enabledWhen?.conditions[0].fieldId).toBe(newId);
    // `true` in an expression is the constant, never the element.
    expect((form.elements[newId] as NumberElement).validations[0].expression).toBe('true');
  });

  it('keeps blank expressions, even ones the expression lexer cannot read', () => {
    const input = handWrittenForm();
    (input.elements['name'] as TextElement).defaultValue = {
      kind: 'expression',
      expression: ' ',
    };

    const form = regenerateIds(importFormSchema.parse(input));

    const name = Object.values(form.elements).find((el) => el.label.startsWith('Name'));
    expect((name as TextElement).defaultValue).toEqual({ kind: 'expression', expression: ' ' });
  });
});

describe('importFormSchema', () => {
  it('reports an expression that cannot be parsed at its path, but not an empty one', () => {
    const input = handWrittenForm();
    (input.elements['age'] as NumberElement).validations[0].expression = 'age >= (18';
    (input.elements['name'] as TextElement).defaultValue = { kind: 'expression', expression: ' ' };

    const { error } = importFormSchema.safeParse(input);

    expect(error?.issues).toEqual([
      expect.objectContaining({
        path: ['elements', 'age', 'validations', 0, 'expression'],
        message: expect.stringMatching(/^Expected \)/),
      }),
    ]);
  });
});
