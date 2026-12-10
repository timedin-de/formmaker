import { childrenOf, type FormDefinition } from '@shared/model';
import { formDefinitionSchema } from '@shared/schemas';
import { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { FormEntity, SubmissionEntity } from '../entities/form.js';
import { SessionEntity, UserEntity } from '../entities/user.js';
import { RemoveUnusedFormFields1796432943004 } from './1796432943004-RemoveUnusedFormFields.js';
import { RemoveUnusedElementFields1796432943005 } from './1796432943005-RemoveUnusedElementFields.js';
import { RemoveMultipleFiles1796432943008 } from './1796432943008-RemoveMultipleFiles.js';
import { UnderscoreElementIds1796432943009 } from './1796432943009-UnderscoreElementIds.js';
import { migrations } from './index.js';

function source(synchronize: boolean): DataSource {
  return new DataSource({
    type: 'better-sqlite3',
    database: ':memory:',
    entities: [UserEntity, SessionEntity, FormEntity, SubmissionEntity],
    migrations,
    synchronize,
  });
}

const tables = ['forms', 'sessions', 'submissions', 'users'];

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
    const elements = {
      amount: { ...unruled, id: 'amount', type: 'number', placeholder: '', decimals: 2 },
      upload: { ...file, id: 'upload', accept: 'pdf, .docx' },
      ruled: { ...file, id: 'ruled', accept: '.pdf', validations: [fileRule] },
      day: { ...unruled, id: 'day', type: 'date', placeholder: 'Pick a day' },
      at: {
        ...unruled,
        id: 'at',
        type: 'time',
        placeholder: '',
        timeInterval: { value: 1, multiplier: '60' },
      },
    };
    await withMigratedForm(elements, async (read, ds) => {
      const form = await read();
      expect(formDefinitionSchema.safeParse(form).success).toBe(true);
      expect(form.elements['amount']).not.toHaveProperty('decimals');
      expect(form.elements['upload']).not.toHaveProperty('accept');
      expect(form.elements['upload']).toMatchObject({
        validations: [{ rule: 'fileType', accept: 'pdf, .docx' }],
      });
      // An existing rule wins over the dropped field.
      expect(form.elements['ruled']).toMatchObject({ validations: [fileRule] });
      expect(form.elements['day']).not.toHaveProperty('placeholder');
      expect(form.elements['at']).not.toHaveProperty('placeholder');

      await new RemoveUnusedElementFields1796432943005().down(ds.createQueryRunner());
      const reverted = await read();
      expect(reverted.elements['day']).toMatchObject({ placeholder: '' });
      expect(reverted.elements['at']).toMatchObject({ placeholder: '' });
    });
  });

  it('turns a required rule into the required flag', async () => {
    const minLength = { id: 'r2', rule: 'minLength', value: 2, message: 'Too short' };
    const elements = {
      ruled: {
        ...textQuestion,
        id: 'ruled',
        validations: [{ id: 'r1', rule: 'required', message: 'Needed' }, minLength],
      },
      flagged: { ...textQuestion, id: 'flagged', required: true, validations: [] },
      optional: { ...textQuestion, id: 'optional', validations: [minLength] },
    };
    await withMigratedForm(elements, async (read) => {
      const form = formDefinitionSchema.parse(await read());
      expect(form.elements['ruled']).toMatchObject({ required: true, validations: [minLength] });
      expect(form.elements['flagged']).toMatchObject({ required: true, validations: [] });
      expect(form.elements['optional']).toMatchObject({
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
      { q: { ...textQuestion, id: 'q', validations: rules } },
      async (read) => {
        const form = formDefinitionSchema.parse(await read());
        const element = form.elements['q'];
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
    const elements = {
      single: { ...file, id: 'single', multiple: false, validations: [size] },
      unset: { ...file, id: 'unset', validations: [] },
      singleCapped: { ...file, id: 'singleCapped', multiple: false, validations: [maxFiles(4)] },
      several: { ...file, id: 'several', multiple: true, validations: [maxFiles(4)] },
      open: { ...file, id: 'open', multiple: true, validations: [] },
    };
    await withMigratedForm(elements, async (read, ds) => {
      const form = formDefinitionSchema.parse(await read());
      const rules = (id: string) => {
        const element = form.elements[id];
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

  it('joins the uuid parts of question and page ids with underscores', async () => {
    const uuid = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
    const underscored = uuid.replaceAll('-', '_');
    const [price, tax, page] = [`q_${uuid}`, `q_${uuid.replace('0a', 'ff')}`, `page_${uuid}`];
    const total = {
      ...question,
      id: 'total',
      type: 'calculation',
      label: `Total of {{${price}}}`,
      expression: `${price}-${tax}`,
    };
    const stored = {
      id: 'f1',
      name: 'Form',
      schemaVersion: 2,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
      pages: [{ id: page, title: 'Page', subtitle: '', children: [price, tax, 'total'] }],
      elements: {
        [price]: { ...textQuestion, id: price, validations: [] },
        [tax]: { ...textQuestion, id: tax, validations: [] },
        total,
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
      const read = async (table: string, id: string): Promise<string> =>
        (await ds.query(`SELECT document FROM ${table} WHERE id = ?`, [id]))[0].document;

      const priceId = `q_${underscored}`;
      const taxId = `q_${underscored.replace('0a', 'ff')}`;
      const form = JSON.parse(await read('forms', 'f1'));
      expect(form.pages[0]).toMatchObject({
        id: `page_${underscored}`,
        children: [priceId, taxId, 'total'],
      });
      expect(Object.keys(form.elements)).toEqual([priceId, taxId, 'total']);
      expect(form.elements[priceId].id).toBe(priceId);
      expect(form.elements.total).toMatchObject({
        label: `Total of {{${priceId}}}`,
        expression: `${priceId}-${taxId}`,
      });
      // The submission's own id is no element id and stays.
      expect(JSON.parse(await read('submissions', 's1'))).toEqual({
        ...submission,
        values: { [priceId]: '5' },
      });

      await new UnderscoreElementIds1796432943009().down(ds.createQueryRunner());
      expect(JSON.parse(await read('forms', 'f1'))).toEqual(stored);
      expect(JSON.parse(await read('submissions', 's1'))).toEqual(submission);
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
        label: `Hi {{first-name}}, {{${bare}}} of {{address.street}}`,
        validations: [
          { id: 'c', rule: 'custom', expression: `length(${bare}) > length(address.street)` },
        ],
      },
    };
    await withMigratedForm(elements, async (read) => {
      const form = formDefinitionSchema.parse(await read());
      const fixed = `q_${bare.replaceAll('-', '_')}`;
      // Bare uuids get the prefix whatever they start with.
      const letteredFixed = `q_${lettered.replaceAll('-', '_')}`;
      expect(form.pages[0].children).toEqual([
        fixed,
        letteredFixed,
        'first_name_2',
        'first_name',
        'address',
        'address_street',
        'pick',
        'shown',
      ]);
      expect(form.elements[fixed].id).toBe(fixed);
      expect(form.elements['first_name_2'].id).toBe('first_name_2');
      expect(form.elements['address_street'].id).toBe('address_street');
      expect(form.elements['shown']).toMatchObject({
        label: `Hi {{first_name_2}}, {{${fixed}}} of {{address_street}}`,
        validations: [{ expression: `length(${fixed}) > length(address_street)` }],
      });
      // Option ids are no element ids and stay.
      expect(form.elements['pick']).toMatchObject({ options: [option] });
    });
  });

  it('renames references only, not values or text that look like ids', async () => {
    const text = (id: string) => ({ ...textQuestion, id, validations: [] });
    const elements = {
      '1': text('1'),
      '-1': text('-1'),
      '': text(''),
      'first-name': { ...text('first-name'), label: 'first-name' },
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
            expression: "concat('first-name',\n\tfirst-name) == 1 || 1 == -1",
          },
        ],
      },
    };
    const values = { 'first-name': 'first-name', '1': 1, '-1': -1, '': '' };
    await withMigratedForm(
      elements,
      async (read, ds) => {
        const form = await read();
        expect(Object.keys(form.elements).sort()).toEqual([
          'first_name',
          'q_',
          'q_1',
          'q__1',
          'shown',
        ]);
        expect(form.elements['q_1']).toMatchObject({ id: 'q_1', width: 1 });
        expect(form.elements['first_name']).toMatchObject({ label: 'first-name' });
        expect(form.elements['shown']).toMatchObject({
          defaultValue: { kind: 'static', value: 'first-name' },
          enabledWhen: {
            conditions: [
              { fieldId: 'q_1', operand: { kind: 'literal', value: 'first-name' } },
              { fieldId: '' },
            ],
          },
          // The signed number stays a number.
          validations: [{ expression: "concat('first-name',\n\tfirst_name) == 1 || 1 == -1" }],
        });
        const [row] = await ds.query(`SELECT document FROM submissions WHERE id = 's1'`);
        expect(JSON.parse(row.document).values).toEqual({
          first_name: 'first-name',
          q_1: 1,
          q__1: -1,
          q_: '',
        });
      },
      values,
    );
  });

  it('keeps the answers of deleted elements apart from renamed ones', async () => {
    // `first_name` was deleted; its answers stay in the submissions.
    const elements = { 'first-name': { ...textQuestion, id: 'first-name', validations: [] } };
    const values = { first_name: 'old', 'first-name': 'new' };
    await withMigratedForm(
      elements,
      async (read, ds) => {
        expect(Object.keys((await read()).elements)).toEqual(['first_name_2']);
        const [row] = await ds.query(`SELECT document FROM submissions WHERE id = 's1'`);
        expect(JSON.parse(row.document).values).toEqual({ first_name: 'old', first_name_2: 'new' });
      },
      values,
    );
  });
});
