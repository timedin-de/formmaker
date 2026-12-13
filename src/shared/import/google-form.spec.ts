import { evalConditionGroup } from '../engine/condition-engine';
import { formDefinitionSchema } from '../schemas';
import { convertGoogleForm, extractGoogleFormData } from './google-form';

const option = (label: string, other = 0) => [label, null, null, null, other];

/** A Google Form's FB_PUBLIC_LOAD_DATA_ with one item of most types. */
const DATA = [
  null,
  [
    'Form description',
    [
      [1, 'Name', 'Your name', 0, [[11, null, 1, null, [[6, 203, ['2'], 'Too short']]]]],
      [2, 'Age', null, 0, [[12, null, 0, null, [[1, 7, ['18', '99'], 'Adults only']]]]],
      [3, 'Color', null, 2, [[13, [option('Red'), option('', 1)], 1]]],
      [4, 'Toppings', null, 4, [[14, [option('A'), option('B')], 0, null, [[7, 204, ['2']]]]]],
      [5, 'Happy?', null, 5, [[15, [['1'], ['2'], ['3'], ['4'], ['5']], 0, ['No', 'Yes']]]],
      [6, 'Next part', 'More', 8, null, -2],
      [7, 'Header', 'Text', 6, null],
      [
        8,
        'Grid',
        null,
        7,
        [
          [18, [['x'], ['y']], 1, ['Row 1'], null, null, null, null, null, null, null, [0]],
          [19, [['x'], ['y']], 0, ['Row 2'], null, null, null, null, null, null, null, [1]],
        ],
      ],
      [9, 'When', null, 9, [[20, null, 0, null, null, null, null, [1, 1]]]],
      [10, 'Code', null, 0, [[21, null, 0, null, [[4, 301, ['[A-Z]+'], 'Caps']]]]],
      [11, 'Pick', null, 3, [[22, [['One', null, 123]], 0]]],
    ],
    null,
    null,
    null,
    null,
    null,
    null,
    'My form',
  ],
  '/forms',
  'My form file',
  ...Array<null>(10).fill(null),
  'e/ABC',
];

describe('convertGoogleForm', () => {
  const { form, warnings } = convertGoogleForm(DATA, { now: new Date(0) });
  const el = (id: string) => form.elements[id];

  it('produces a valid, importable form', () => {
    expect(() => formDefinitionSchema.parse(form)).not.toThrow();
    expect(form).toMatchObject({ id: 'gform_ABC', name: 'My form', schemaVersion: 2 });
  });

  it('starts a page at each page break', () => {
    expect(form.pages.map((p) => [p.title, p.subtitle, p.children])).toEqual([
      ['My form', 'Form description', ['q_g1', 'q_g2', 'q_g3', 'q_g3_other', 'q_g4', 'q_g5']],
      ['Next part', 'More', ['q_g7', 'q_g8', 'q_g9', 'q_g10', 'q_g11']],
    ]);
  });

  it('maps text validations', () => {
    expect(el('q_g1')).toMatchObject({
      type: 'text',
      required: true,
      description: 'Your name',
      validations: [{ rule: 'minLength', value: 2, message: 'Too short' }],
    });
    expect(el('q_g2')).toMatchObject({
      type: 'number',
      validations: [{ rule: 'between', value: 18, valueTo: 99, message: 'Adults only' }],
    });
    expect(el('q_g10')).toMatchObject({
      validations: [{ rule: 'pattern', pattern: '^(?:[A-Z]+)$' }],
    });
  });

  it('adds a conditional text question for "Other"', () => {
    expect(el('q_g3')).toMatchObject({
      type: 'choice',
      options: [
        { id: 'q_g3_o1', label: 'Red' },
        { id: 'q_g3_other', label: 'Other' },
      ],
    });
    expect(el('q_g3_other')).toMatchObject({
      type: 'text',
      required: true,
      enabledWhen: {
        conditions: [{ fieldId: 'q_g3', operator: 'eq', operand: { value: 'q_g3_other' } }],
      },
    });
  });

  it('maps checkboxes, scales, sections, grids and dates', () => {
    expect(el('q_g4')).toMatchObject({
      type: 'multiChoice',
      validations: [
        { rule: 'minCount', value: 2 },
        { rule: 'maxCount', value: 2 },
      ],
    });
    expect(el('q_g5')).toMatchObject({
      type: 'scale',
      min: 1,
      max: 5,
      minLabel: 'No',
      maxLabel: 'Yes',
    });
    expect(el('q_g7')).toMatchObject({ type: 'section', label: 'Header', description: 'Text' });
    expect(el('q_g8')).toMatchObject({ type: 'group', children: ['q_g18', 'q_g19'] });
    expect(el('q_g18')).toMatchObject({ type: 'choice', label: 'Row 1', required: true });
    expect(el('q_g19')).toMatchObject({ type: 'multiChoice', label: 'Row 2' });
    expect(el('q_g9')).toMatchObject({ type: 'dateTime' });
  });

  it('has nothing to warn about', () => {
    expect(warnings).toEqual([]);
  });
});

describe('convertGoogleForm section navigation', () => {
  const goTo = (label: string, target: number) => [label, null, target, null, 0];
  const more = (id: number, no: number, required = 1) => [
    id,
    'More participants?',
    null,
    2,
    [[id * 10, [goTo('Yes', -2), goTo('No', no)], required]],
  ];
  const name = (id: number) => [id, 'Name', null, 0, [[id * 10, null, 0]]];
  const pageBreak = (id: number, title: string, after: number | null = null) => [
    id,
    title,
    null,
    8,
    null,
    after,
  ];

  // 1: "more?" yes → 2, no → submit; 2: "more?" yes → 3, no → 4 (closing);
  // 3: always → 4; 4: closing page.
  const data = [
    null,
    [
      '',
      [
        more(1, -3),
        pageBreak(100, 'Participant 2'),
        name(2),
        more(3, 400),
        pageBreak(200, 'Participant 3'),
        name(4),
        pageBreak(400, 'Closing'),
        name(5),
      ],
      null,
      null,
      null,
      null,
      null,
      null,
      'Signup',
    ],
  ];
  const { form, warnings } = convertGoogleForm(data, { now: new Date(0) });
  const reached = (values: Record<string, string>) =>
    form.pages.filter((p) => evalConditionGroup(p.enabledWhen, values)).map((p) => p.title);

  it('turns "go to section based on answer" into page conditions', () => {
    expect(() => formDefinitionSchema.parse(form)).not.toThrow();
    expect(warnings).toEqual([]);
    expect(reached({ q_g1: 'q_g1_o2' })).toEqual(['Signup']);
    expect(reached({ q_g1: 'q_g1_o1', q_g3: 'q_g3_o2' })).toEqual([
      'Signup',
      'Participant 2',
      'Closing',
    ]);
    expect(reached({ q_g1: 'q_g1_o1', q_g3: 'q_g3_o1' })).toEqual([
      'Signup',
      'Participant 2',
      'Participant 3',
      'Closing',
    ]);
  });

  it('ignores answers left on a page that is skipped', () => {
    // "Yes" on page 2 is still stored, but page 2 is skipped once page 1 says "No".
    expect(reached({ q_g1: 'q_g1_o2', q_g3: 'q_g3_o1' })).toEqual(['Signup']);
  });

  it('follows "after section" and the default for unanswered questions', () => {
    const optional = convertGoogleForm(
      [
        null,
        [
          '',
          [more(1, 300, 0), pageBreak(200, 'Skipped', 300), pageBreak(300, 'End')],
          ...Array<null>(6).fill(null),
          'F',
        ],
      ],
      { now: new Date(0) },
    ).form;
    const titles = (values: Record<string, string>) =>
      optional.pages.filter((p) => evalConditionGroup(p.enabledWhen, values)).map((p) => p.title);
    // The break of "Skipped" says: after the first section go to "End".
    expect(titles({})).toEqual(['F', 'End']);
    expect(titles({ q_g1: 'q_g1_o2' })).toEqual(['F', 'End']);
    expect(titles({ q_g1: 'q_g1_o1' })).toEqual(['F', 'Skipped', 'End']);
  });

  it('treats a jump back as submitting', () => {
    const back = convertGoogleForm(
      [
        null,
        [
          '',
          [pageBreak(100, 'A'), more(1, 100), pageBreak(200, 'B')],
          ...Array<null>(6).fill(null),
          'F',
        ],
      ],
      { now: new Date(0) },
    );
    expect(back.warnings).toEqual([
      '"More participants?": jump back to "A" treated as "submit form"',
    ]);
  });
});

describe('extractGoogleFormData', () => {
  it('reads the embedded data', () => {
    const html = `<script>var FB_PUBLIC_LOAD_DATA_ = [null,["d",[]]];</script>`;
    expect(extractGoogleFormData(html)).toEqual([null, ['d', []]]);
  });

  it('fails on a page without form data', () => {
    expect(() => extractGoogleFormData('<html></html>')).toThrow(/FB_PUBLIC_LOAD_DATA_/);
  });
});
