import { childrenOf, ELEMENT_ID_RE, type FormDefinition } from '@shared/model';
import { formDefinitionSchema } from '@shared/schemas';
import { id } from '@test/helper/forms';
import { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { FormEntity, SubmissionEntity } from '../entities/form.js';
import { SubmissionFileEntity } from '../entities/submission-file.js';
import { SessionEntity, UserEntity } from '../entities/user.js';
import { RemoveUnusedFormFields1796432943004 } from './1796432943004-RemoveUnusedFormFields.js';
import { RemoveUnusedElementFields1796432943005 } from './1796432943005-RemoveUnusedElementFields.js';
import { RemoveMultipleFiles1796432943008 } from './1796432943008-RemoveMultipleFiles.js';
import { CompactElementIds1796432943009 } from './1796432943009-CompactElementIds.js';
import { StoreSubmissionFiles1796432943011 } from './1796432943011-StoreSubmissionFiles.js';
import { migrations } from './index.js';

function source(synchronize: boolean): DataSource {
  return new DataSource({
    type: 'better-sqlite3',
    database: ':memory:',
    entities: [UserEntity, SessionEntity, FormEntity, SubmissionEntity, SubmissionFileEntity],
    migrations,
    synchronize,
  });
}

const tables = ['forms', 'sessions', 'submission_file', 'submissions', 'users'];

/** The fields every stored question had in schema version 2. */
const question = {
  label: 'Q',
  description: '',
  width: 1,
  required: false,
  readonly: false,
  defaultValue: null,
};
const textQuestion = { ...question, type: 'text', inputType: 'text', placeholder: '' };

/**
 * `elements` keyed and identified by the generated id of their name (see `id`), so the
 * migration to generated ids leaves them alone.
 */
const generated = (elements: Record<string, object>): Record<string, object> =>
  Object.fromEntries(
    Object.entries(elements).map(([name, el]) => [id(name), { ...el, id: id(name) }]),
  );

/**
 * Stores a schema version 2 form with `elements` on one page in a database created by the
 * old synchronize, with a submission `s1` of `values` if given, runs every migration and
 * then `check`, which reads the form back.
 */
async function withMigratedForm(
  elements: Record<string, object>,
  check: (read: () => Promise<FormDefinition>, ds: DataSource) => Promise<void>,
  values?: Record<string, unknown>,
): Promise<void> {
  const stored = {
    id: 'f1',
    name: 'Form',
    schemaVersion: 2,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
    pages: [{ id: 'p1', title: 'Page', subtitle: '', children: Object.keys(elements) }],
    elements,
  };
  const ds = await source(true).initialize();
  try {
    await ds.query(`INSERT INTO users VALUES ('u1', 'a@b.c', 'hash', 'admin', 'now')`);
    await ds.query(`INSERT INTO forms VALUES ('f1', 'u1', ?, 'now', 'now')`, [
      JSON.stringify(stored),
    ]);
    if (values) {
      await ds.query(
        `INSERT INTO submissions (id, form_id, document, submitted_at) VALUES ('s1', 'f1', ?, 'now')`,
        [JSON.stringify({ id: 's1', formId: 'f1', values })],
      );
    }
    await ds.runMigrations();
    const read = async (): Promise<FormDefinition> =>
      JSON.parse((await ds.query(`SELECT document FROM forms WHERE id = 'f1'`))[0].document);
    await check(read, ds);
  } finally {
    await ds.destroy();
  }
}

describe('migrations', () => {
  it('builds the full schema on an empty database without drift', async () => {
    const ds = await source(false).initialize();
    try {
      await ds.runMigrations();
      for (const name of tables) expect(await ds.createQueryRunner().hasTable(name)).toBe(true);
      const sql = await ds.driver.createSchemaBuilder().log();
      expect(sql.upQueries).toEqual([]);
    } finally {
      await ds.destroy();
    }
  });

  it('keeps data in a database created by the old synchronize', async () => {
    const ds = await source(true).initialize();
    try {
      await ds.query(`INSERT INTO users VALUES ('u1', 'a@b.c', 'hash', 'admin', 'now')`);
      await ds.runMigrations();
      expect(await ds.query('SELECT id FROM users')).toEqual([{ id: 'u1' }]);
      expect((await ds.query('SELECT name FROM migrations')).length).toBe(migrations.length);
    } finally {
      await ds.destroy();
    }
  });

  it('moves legacy maxLength and number min/max properties into validation rules', async () => {
    const legacy = {
      id: 'f1',
      name: 'Legacy',
      version: 1,
      schemaVersion: 1,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
      settings: { navigation: 'auto' },
      pages: [
        {
          id: 'p1',
          title: 'Page',
          elements: [
            { id: 'default', type: 'text', label: 'Default', inputType: 'text', maxLength: 255 },
            {
              id: 'ruled',
              type: 'longText',
              label: 'Ruled',
              maxLength: 1000,
              validations: [
                { id: 'v1', rule: 'maxLength', value: 500, message: 'This value is invalid' },
              ],
            },
            {
              id: 'group',
              type: 'group',
              label: 'Group',
              elements: [{ id: 'custom', type: 'text', label: 'Custom', maxLength: 20 }],
            },
            { id: 'range', type: 'number', label: 'Range', min: 0, max: 10 },
            {
              id: 'ruledMax',
              type: 'number',
              label: 'Ruled max',
              max: 99,
              validations: [{ id: 'v2', rule: 'max', value: 50 }],
            },
            {
              id: 'scale',
              type: 'scale',
              label: 'Scale',
              min: 1,
              max: 5,
              step: 1,
              minLabel: '',
              maxLabel: '',
            },
          ],
        },
      ],
    };
    const ds = await source(true).initialize();
    try {
      await ds.query(`INSERT INTO users VALUES ('u1', 'a@b.c', 'hash', 'admin', 'now')`);
      await ds.query(`INSERT INTO forms VALUES ('f1', 'u1', ?, 'now', 'now')`, [
        JSON.stringify(legacy),
      ]);
      await ds.runMigrations();

      const [row] = await ds.query(`SELECT document FROM forms WHERE id = 'f1'`);
      const form = formDefinitionSchema.parse(JSON.parse(row.document));
      const [plain, ruled, group, range, ruledMax, scale] = childrenOf(form, form.pages[0]);
      expect(plain.type === 'text' && plain.validations).toEqual([]);
      // The built-in "This value is invalid" the limits got is dropped by a later migration.
      expect(ruled.type === 'longText' && ruled.validations).toEqual([
        { id: 'v1', rule: 'maxLength', value: 500 },
      ]);
      const custom = group.type === 'group' ? childrenOf(form, group)[0] : undefined;
      expect(custom?.type === 'text' && custom.validations).toEqual([
        { id: expect.any(String), rule: 'maxLength', value: 20 },
      ]);
      expect(range.type === 'number' && range.validations).toEqual([
        { id: expect.any(String), rule: 'min', value: 0 },
        { id: expect.any(String), rule: 'max', value: 10 },
      ]);
      expect(ruledMax.type === 'number' && ruledMax.validations).toEqual([
        { id: 'v2', rule: 'max', value: 50 },
      ]);
      expect(scale).toMatchObject({ min: 1, max: 5, validations: [] });
    } finally {
      await ds.destroy();
    }
  });

  it('removes unused form fields and restores the defaults on revert', async () => {
    const stored = {
      id: 'f1',
      name: 'Unused fields',
      description: 'Only on the list',
      version: 1,
      schemaVersion: 2,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
      settings: { submitLabel: 'Send', showProgress: false, allowBack: false },
      pages: [{ id: 'p1', title: 'Page', subtitle: '', children: [] }],
      elements: {},
    };
    const submission = {
      id: 's1',
      formId: 'f1',
      formVersion: 1,
      submittedAt: '2026-01-01T00:00:00.000Z',
      durationMs: 0,
      values: {},
    };
    const ds = await source(true).initialize();
    try {
      await ds.query(`INSERT INTO users VALUES ('u1', 'a@b.c', 'hash', 'admin', 'now')`);
      await ds.query(`INSERT INTO forms VALUES ('f1', 'u1', ?, 'now', 'now')`, [
        JSON.stringify(stored),
      ]);
      await ds.query(
        `INSERT INTO submissions (id, form_id, document, submitted_at) VALUES ('s1', 'f1', ?, 'now')`,
        [JSON.stringify(submission)],
      );
      await ds.runMigrations();
      const read = async (table: string, id: string): Promise<Record<string, unknown>> =>
        JSON.parse(
          (await ds.query(`SELECT document FROM ${table} WHERE id = ?`, [id]))[0].document,
        );

      const form = await read('forms', 'f1');
      expect(form).not.toHaveProperty('settings');
      expect(form).not.toHaveProperty('description');
      expect(form).not.toHaveProperty('version');
      expect(formDefinitionSchema.safeParse(form).success).toBe(true);
      expect(await read('submissions', 's1')).not.toHaveProperty('formVersion');

      await new RemoveUnusedFormFields1796432943004().down(ds.createQueryRunner());
      expect(await read('forms', 'f1')).toMatchObject({
        settings: { showProgress: true, allowBack: true, navigation: 'auto' },
        description: '',
        version: 1,
      });
      expect(await read('submissions', 's1')).toMatchObject({ formVersion: 1 });
    } finally {
      await ds.destroy();
    }
  });

  it('removes unused element fields and turns accept into a file type rule', async () => {
    const fileRule = { id: 'r1', rule: 'fileType', accept: '.png', message: 'Images only' };
    // `multiple`, so the later RemoveMultipleFiles adds no max files rule.
    const unruled = { ...question, validations: [] };
    const file = { ...unruled, type: 'file', multiple: true };
    const elements = generated({
      amount: { ...unruled, type: 'number', placeholder: '', decimals: 2 },
      upload: { ...file, accept: 'pdf, .docx' },
      ruled: { ...file, accept: '.pdf', validations: [fileRule] },
      day: { ...unruled, type: 'date', placeholder: 'Pick a day' },
      at: {
        ...unruled,
        type: 'time',
        placeholder: '',
        timeInterval: { value: 1, multiplier: '60' },
      },
    });
    await withMigratedForm(elements, async (read, ds) => {
      const form = await read();
      expect(formDefinitionSchema.safeParse(form).success).toBe(true);
      expect(form.elements[id('amount')]).not.toHaveProperty('decimals');
      expect(form.elements[id('upload')]).not.toHaveProperty('accept');
      expect(form.elements[id('upload')]).toMatchObject({
        validations: [{ rule: 'fileType', accept: 'pdf, .docx' }],
      });
      // An existing rule wins over the dropped field.
      expect(form.elements[id('ruled')]).toMatchObject({ validations: [fileRule] });
      expect(form.elements[id('day')]).not.toHaveProperty('placeholder');
      expect(form.elements[id('at')]).not.toHaveProperty('placeholder');

      await new RemoveUnusedElementFields1796432943005().down(ds.createQueryRunner());
      const reverted = await read();
      expect(reverted.elements[id('day')]).toMatchObject({ placeholder: '' });
      expect(reverted.elements[id('at')]).toMatchObject({ placeholder: '' });
    });
  });

  it('turns a required rule into the required flag', async () => {
    const minLength = { id: 'r2', rule: 'minLength', value: 2, message: 'Too short' };
    const elements = generated({
      ruled: {
        ...textQuestion,
        validations: [{ id: 'r1', rule: 'required', message: 'Needed' }, minLength],
      },
      flagged: { ...textQuestion, required: true, validations: [] },
      optional: { ...textQuestion, validations: [minLength] },
    });
    await withMigratedForm(elements, async (read) => {
      const form = formDefinitionSchema.parse(await read());
      expect(form.elements[id('ruled')]).toMatchObject({
        required: true,
        validations: [minLength],
      });
      expect(form.elements[id('flagged')]).toMatchObject({ required: true, validations: [] });
      expect(form.elements[id('optional')]).toMatchObject({
        required: false,
        validations: [minLength],
      });
    });
  });

  it('drops stored built-in rule messages and keeps the author’s own', async () => {
    const rules = [
      { id: 'en', rule: 'minLength', value: 2, message: 'Must be at least {detail} characters' },
      {
        id: 'de',
        rule: 'maxLength',
        value: 9,
        message: 'Darf höchstens {detail} Zeichen lang sein',
      },
      { id: 'default', rule: 'pattern', pattern: '^a', message: 'This value is invalid' },
      { id: 'own', rule: 'custom', expression: 'true', message: 'Please check again' },
      // Built-in text of another rule type is the author's own here.
      { id: 'other', rule: 'pattern', pattern: '^h', message: 'Enter a valid URL' },
    ];
    await withMigratedForm(
      generated({ q: { ...textQuestion, validations: rules } }),
      async (read) => {
        const form = formDefinitionSchema.parse(await read());
        const element = form.elements[id('q')];
        const messages = 'validations' in element ? element.validations.map((r) => r.message) : [];
        expect(messages).toEqual([
          undefined,
          undefined,
          undefined,
          'Please check again',
          'Enter a valid URL',
        ]);
      },
    );
  });

  it('turns the multiple files flag into a max files rule', async () => {
    const file = { ...question, type: 'file' };
    const maxFiles = (value: number) => ({ id: 'm', rule: 'maxFiles', value });
    const size = { id: 's', rule: 'fileSizeMaxMb', value: 5 };
    const elements = generated({
      single: { ...file, multiple: false, validations: [size] },
      unset: { ...file, validations: [] },
      singleCapped: { ...file, multiple: false, validations: [maxFiles(4)] },
      several: { ...file, multiple: true, validations: [maxFiles(4)] },
      open: { ...file, multiple: true, validations: [] },
    });
    await withMigratedForm(elements, async (read, ds) => {
      const form = formDefinitionSchema.parse(await read());
      const rules = (name: string) => {
        const element = form.elements[id(name)];
        expect(element).not.toHaveProperty('multiple');
        return 'validations' in element ? element.validations : [];
      };
      const one = { rule: 'maxFiles', value: 1 };
      expect(rules('single')).toEqual([size, expect.objectContaining(one)]);
      expect(rules('unset')).toEqual([expect.objectContaining(one)]);
      expect(rules('singleCapped')).toEqual([maxFiles(1)]);
      expect(rules('several')).toEqual([maxFiles(4)]);
      expect(rules('open')).toEqual([]);

      await new RemoveMultipleFiles1796432943008().down(ds.createQueryRunner());
      const multiple = Object.values((await read()).elements).map(
        (el) => (el as { multiple?: boolean }).multiple,
      );
      expect(multiple).toEqual([false, false, false, true, true]);
    });
  });

  it('drops the - of generated question ids, not of page ids', async () => {
    const uuid = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
    const generatedId = (first: string) => `q_${uuid.replace('0a', first)}`;
    const compact = (hyphenated: string) => hyphenated.replaceAll('-', '');
    const [price, tax, totalId, page] = [
      generatedId('0a'),
      generatedId('ff'),
      generatedId('ee'),
      `page_${uuid}`,
    ];
    const total = {
      ...textQuestion,
      id: totalId,
      label: `Total of {{${price}}}`,
      defaultValue: { kind: 'expression', expression: `${price}-${tax}` },
      validations: [],
    };
    const stored = {
      id: 'f1',
      name: 'Form',
      schemaVersion: 2,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
      pages: [{ id: page, title: 'Page', subtitle: '', children: [price, tax, totalId] }],
      elements: {
        [price]: { ...textQuestion, id: price, validations: [] },
        [tax]: { ...textQuestion, id: tax, validations: [] },
        [totalId]: total,
      },
    };
    const submission = { id: `submission_${uuid}`, formId: 'f1', values: { [price]: '5' } };
    const ds = await source(true).initialize();
    try {
      await ds.query(`INSERT INTO users VALUES ('u1', 'a@b.c', 'hash', 'admin', 'now')`);
      await ds.query(`INSERT INTO forms VALUES ('f1', 'u1', ?, 'now', 'now')`, [
        JSON.stringify(stored),
      ]);
      await ds.query(
        `INSERT INTO submissions (id, form_id, document, submitted_at) VALUES ('s1', 'f1', ?, 'now')`,
        [JSON.stringify(submission)],
      );
      await ds.runMigrations();
      const read = async (table: string, rowId: string): Promise<string> =>
        (await ds.query(`SELECT document FROM ${table} WHERE id = ?`, [rowId]))[0].document;

      const [priceId, taxId, newTotalId] = [price, tax, totalId].map(compact);
      const form = JSON.parse(await read('forms', 'f1'));
      expect(form.pages[0]).toMatchObject({ id: page, children: [priceId, taxId, newTotalId] });
      expect(Object.keys(form.elements)).toEqual([priceId, taxId, newTotalId]);
      expect(form.elements[priceId].id).toBe(priceId);
      expect(form.elements[newTotalId]).toMatchObject({
        label: `Total of {{${priceId}}}`,
        defaultValue: { expression: `${priceId}-${taxId}` },
      });
      // The submission's own id is no element id and stays.
      expect(JSON.parse(await read('submissions', 's1'))).toEqual({
        ...submission,
        values: { [priceId]: '5' },
      });

      // Written in this version: `-` is a minus and `length` a called function.
      form.elements[newTotalId].validations = [
        { id: 'c', rule: 'custom', expression: `${priceId}-length(${taxId}) > ${taxId}- 1` },
      ];
      await ds.query(`UPDATE forms SET document = ? WHERE id = 'f1'`, [JSON.stringify(form)]);

      const migratedSubmission = await read('submissions', 's1');
      await new CompactElementIds1796432943009().down(ds.createQueryRunner());
      // Ids stay compact. Older versions read `a-b` as one name, so a minus after a name
      // gets a space.
      expect(JSON.parse(await read('forms', 'f1'))).toEqual({
        ...form,
        elements: {
          ...form.elements,
          [newTotalId]: {
            ...form.elements[newTotalId],
            defaultValue: { kind: 'expression', expression: `${priceId} -${taxId}` },
            validations: [
              {
                id: 'c',
                rule: 'custom',
                expression: `${priceId} -length(${taxId}) > ${taxId} - 1`,
              },
            ],
          },
        },
      });
      expect(await read('submissions', 's1')).toBe(migratedSubmission);
    } finally {
      await ds.destroy();
    }
  });

  it('gives ids from older versions a name expressions can read', async () => {
    const bare = '5917a620-1417-4e7f-b6cd-5552332b4d1a';
    const lettered = 'abcdef01-1417-4e7f-b6cd-5552332b4d1a';
    const option = { id: 'aaaaaaaa-1417-4e7f-b6cd-5552332b4d1a', label: 'Yes' };
    const text = (id: string) => ({ ...textQuestion, id, validations: [] });
    const elements = {
      [bare]: text(bare),
      [lettered]: text(lettered),
      'first-name': text('first-name'),
      first_name: text('first_name'),
      address: text('address'),
      'address.street': text('address.street'),
      pick: { ...question, id: 'pick', type: 'choice', options: [option], validations: [] },
      shown: {
        ...textQuestion,
        id: 'shown',
        label: `Hi {{first-name}}, {{${lettered}}} of {{address.street}}, {{${bare}}}`,
        validations: [
          { id: 'c', rule: 'custom', expression: `length(${lettered}) > length(address.street)` },
        ],
      },
    };
    await withMigratedForm(elements, async (read) => {
      // The schema checks that every id is a generated one now.
      const form = formDefinitionSchema.parse(await read());
      const children = form.pages[0].children;
      const [bareId, letteredId, firstNameId, , , streetId, pickId, shownId] = children;
      expect(new Set(children).size).toBe(children.length);
      for (const elementId of children) expect(form.elements[elementId].id).toBe(elementId);
      // Bare uuids get a fresh uuid, not their own one with a prefix.
      expect(bareId).not.toBe(`q_${bare.replaceAll('-', '')}`);
      expect(letteredId).not.toBe(`q_${lettered.replaceAll('-', '')}`);
      // `first-name` and `address.street` are renamed whole, not shadowed by the shorter ids.
      // A name never started with a digit, so `{{<bare uuid>}}` was text and stays text.
      expect(form.elements[shownId]).toMatchObject({
        label: `Hi {{${firstNameId}}}, {{${letteredId}}} of {{${streetId}}}, {{${bare}}}`,
        validations: [{ expression: `length(${letteredId}) > length(${streetId})` }],
      });
      expect(bareId).toMatch(ELEMENT_ID_RE);
      // Option ids are no element ids and stay.
      expect(form.elements[pickId]).toMatchObject({ options: [option] });
    });
  });

  it('renames references only, not values or text that look like ids', async () => {
    const text = (id: string) => ({ ...textQuestion, id, validations: [] });
    const elements = {
      '1': text('1'),
      '-1': text('-1'),
      '': text(''),
      'first-name': { ...text('first-name'), label: 'first-name' },
      '*': text('*'),
      length: text('length'),
      shown: {
        ...textQuestion,
        id: 'shown',
        defaultValue: { kind: 'static', value: 'first-name' },
        enabledWhen: {
          logic: 'all',
          conditions: [
            {
              fieldId: '1',
              operator: 'eq',
              operand: { kind: 'literal', value: 'first-name' },
            },
            // An unset condition, no reference to the element with the empty id.
            { fieldId: '', operator: 'isEmpty' },
          ],
          groups: [],
        },
        validations: [
          {
            id: 'c',
            rule: 'custom',
            expression:
              "concat('first-name',\n\tfirst-name) == 1 || 1 == -1 || length ('abc') * 2 == length || first-name-1 > 0",
          },
        ],
      },
    };
    const values = { 'first-name': 'first-name', '1': 1, '-1': -1, '': '' };
    await withMigratedForm(
      elements,
      async (read, ds) => {
        const form = await read();
        // In key order: the integer key `1` comes first.
        const [one, minusOne, empty, firstName, , length, shown] = form.pages[0].children;
        for (const elementId of form.pages[0].children) expect(elementId).toMatch(ELEMENT_ID_RE);
        expect(form.elements[one]).toMatchObject({ id: one, width: 1 });
        expect(form.elements[firstName]).toMatchObject({ label: 'first-name' });
        expect(form.elements[shown]).toMatchObject({
          defaultValue: { kind: 'static', value: 'first-name' },
          enabledWhen: {
            conditions: [
              { fieldId: one, operand: { kind: 'literal', value: 'first-name' } },
              { fieldId: '' },
            ],
          },
          // Numbers, signed or not, operators and called functions stay; only names change.
          validations: [
            {
              expression: `concat('first-name',\n\t${firstName}) == 1 || 1 == -1 || length ('abc') * 2 == ${length} || ${firstName}-1 > 0`,
            },
          ],
        });
        const [row] = await ds.query(`SELECT document FROM submissions WHERE id = 's1'`);
        expect(JSON.parse(row.document).values).toEqual({
          [firstName]: 'first-name',
          [one]: 1,
          [minusOne]: -1,
          [empty]: '',
        });
      },
      values,
    );
  });

  it('keeps the answers of deleted elements as they are', async () => {
    // `first_name` was deleted; its answers stay in the submissions.
    const elements = { 'first-name': { ...textQuestion, id: 'first-name', validations: [] } };
    const values = { first_name: 'old', 'first-name': 'new' };
    await withMigratedForm(
      elements,
      async (read, ds) => {
        const [firstName] = Object.keys((await read()).elements);
        expect(firstName).toMatch(ELEMENT_ID_RE);
        const [row] = await ds.query(`SELECT document FROM submissions WHERE id = 's1'`);
        expect(JSON.parse(row.document).values).toEqual({ first_name: 'old', [firstName]: 'new' });
      },
      values,
    );
  });

  it('renames the answer keys of submissions past the first batch', async () => {
    const old = 'q_0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
    const stored = {
      id: 'f1',
      name: 'Form',
      schemaVersion: 2,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
      pages: [{ id: 'p1', title: 'Page', subtitle: '', children: [old] }],
      elements: { [old]: { ...textQuestion, id: old, validations: [] } },
    };
    const count = 250;
    const ds = await source(true).initialize();
    try {
      await ds.query(`INSERT INTO users VALUES ('u1', 'a@b.c', 'hash', 'admin', 'now')`);
      await ds.query(`INSERT INTO forms VALUES ('f1', 'u1', ?, 'now', 'now')`, [
        JSON.stringify(stored),
      ]);
      for (let i = 0; i < count; i += 1) {
        await ds.query(
          `INSERT INTO submissions (id, form_id, document, submitted_at) VALUES (?, 'f1', ?, 'now')`,
          [`s${i}`, JSON.stringify({ id: `s${i}`, formId: 'f1', values: { [old]: i } })],
        );
      }
      await ds.runMigrations();
      const rows: { document: string }[] = await ds.query(`SELECT document FROM submissions`);
      expect(rows).toHaveLength(count);
      for (const row of rows) {
        expect(Object.keys(JSON.parse(row.document).values)).toEqual([old.replaceAll('-', '')]);
      }
    } finally {
      await ds.destroy();
    }
  });

  it('clears required and validation rules from readonly questions', async () => {
    const elements = generated({
      locked: {
        ...textQuestion,
        readonly: true,
        required: true,
        validations: [{ id: 'v1', rule: 'minLength', value: 3, message: 'Too short' }],
      },
      editable: {
        ...textQuestion,
        required: true,
        validations: [{ id: 'v2', rule: 'minLength', value: 3, message: 'Too short' }],
      },
    });
    await withMigratedForm(elements, async (read) => {
      const form = formDefinitionSchema.parse(await read());
      const [locked, editable] = childrenOf(form, form.pages[0]);
      expect(
        locked.type === 'text' && [locked.readonly, locked.required, locked.validations],
      ).toEqual([true, false, []]);
      expect(
        editable.type === 'text' && [
          editable.readonly,
          editable.required,
          editable.validations?.length,
        ],
      ).toEqual([false, true, 1]);
    });
  });

  it('moves uploaded files out of the submissions, and back on revert', async () => {
    const [files, sign, tags] = [id('files'), id('sign'), id('tags')];
    const png = 'data:image/png;base64,AAEC/w==';
    const signature = { dataUrl: png, width: 1, height: 1, mimeType: 'image/png' };
    const values = {
      [files]: [
        { name: 'a.png', size: 4, mimeType: 'image/png', dataUrl: png },
        // Older versions took any data URL, and files without one.
        { name: 'b.txt', size: 9, mimeType: 'text/plain', dataUrl: 'data:text/plain,h%C3%A4' },
        { name: 'c.txt', size: 9, mimeType: '' },
      ],
      [sign]: signature,
      [tags]: ['x', 'y'],
    };
    await withMigratedForm(
      {},
      async (_read, ds) => {
        const answers = async () =>
          JSON.parse((await ds.query(`SELECT document FROM submissions`))[0].document).values;
        const file = (name: string, size: number, mimeType: string) => ({
          id: expect.any(String),
          name,
          size,
          mimeType,
        });

        const expected = {
          [files]: [
            file('a.png', 4, 'image/png'),
            file('b.txt', 3, 'text/plain'),
            file('c.txt', 0, ''),
          ],
          [sign]: signature,
          [tags]: ['x', 'y'],
        };
        const migrated = await answers();
        expect(migrated).toEqual(expected);
        const stored = await ds.getRepository(SubmissionFileEntity).find();
        const byId = new Map(stored.map((f) => [f.id, f]));
        const contents = migrated[files].map((f: { id: string }) => byId.get(f.id)?.data);
        expect(contents).toEqual([Buffer.from([0, 1, 2, 255]), Buffer.from('hä'), Buffer.alloc(0)]);
        for (const f of stored) expect(f).toMatchObject({ submissionId: 's1', formId: 'f1' });

        const migration = new StoreSubmissionFiles1796432943011();
        await migration.down(ds.createQueryRunner());
        expect((await answers())[files]).toEqual([
          { name: 'a.png', size: 4, mimeType: 'image/png', dataUrl: png },
          expect.objectContaining({ name: 'b.txt', dataUrl: 'data:text/plain;base64,aMOk' }),
          expect.objectContaining({ dataUrl: 'data:application/octet-stream;base64,' }),
        ]);
        expect(await ds.createQueryRunner().hasTable('submission_file')).toBe(false);

        await migration.up(ds.createQueryRunner());
        // The files get new ids.
        expect(await answers()).toEqual(expected);
      },
      values,
    );
  });

  it('gives a generated id a fresh uuid when its compact one is taken', async () => {
    const hyphenated = (first: string) => `q_${first}1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d`;
    const compact = (first: string) => hyphenated(first).replaceAll('-', '');
    const text = (elementId: string) => ({ ...textQuestion, id: elementId, validations: [] });
    // `aa` is taken by an element, `bb` by the answers of a deleted one.
    const elements = {
      [hyphenated('aa')]: text(hyphenated('aa')),
      [compact('aa')]: text(compact('aa')),
      [hyphenated('bb')]: text(hyphenated('bb')),
    };
    const values = {
      [hyphenated('aa')]: 'a',
      [compact('aa')]: 'kept a',
      [hyphenated('bb')]: 'b',
      [compact('bb')]: 'deleted b',
    };
    await withMigratedForm(
      elements,
      async (read, ds) => {
        const [newA, keptA, newB] = (await read()).pages[0].children;
        expect(keptA).toBe(compact('aa'));
        expect(newA).not.toBe(newB);
        for (const fresh of [newA, newB]) {
          expect(fresh).toMatch(ELEMENT_ID_RE);
          expect([compact('aa'), compact('bb')]).not.toContain(fresh);
        }
        const [row] = await ds.query(`SELECT document FROM submissions WHERE id = 's1'`);
        expect(JSON.parse(row.document).values).toEqual({
          [newA]: 'a',
          [keptA]: 'kept a',
          [newB]: 'b',
          [compact('bb')]: 'deleted b',
        });
      },
      values,
    );
  });
});
