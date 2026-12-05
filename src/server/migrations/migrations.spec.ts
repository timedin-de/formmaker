import { childrenOf, type FormDefinition } from '@shared/model';
import { formDefinitionSchema } from '@shared/schemas';
import { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { FormEntity, SubmissionEntity } from '../entities/form.js';
import { SessionEntity, UserEntity } from '../entities/user.js';
import { RemoveUnusedFormFields1796432943004 } from './1796432943004-RemoveUnusedFormFields.js';
import { RemoveUnusedElementFields1796432943005 } from './1796432943005-RemoveUnusedElementFields.js';
import { RemoveMultipleFiles1796432943008 } from './1796432943008-RemoveMultipleFiles.js';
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
 * old synchronize, runs every migration and then `check`, which reads the form back.
 */
async function withMigratedForm(
  elements: Record<string, object>,
  check: (read: () => Promise<FormDefinition>, ds: DataSource) => Promise<void>,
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
});
