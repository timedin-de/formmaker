import { ConflictException } from '@nestjs/common';
import { createPage, FORM_SCHEMA_VERSION, type FormDefinition } from '@shared/model';
import { submissionsQuerySchema } from '@shared/schemas';
import { DataSource } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FormEntity, SubmissionEntity } from './entities/form.js';
import { SubmissionFileEntity } from './entities/submission-file.js';
import { SessionEntity, UserEntity } from './entities/user.js';
import { migrations } from './migrations/index.js';
import { Repository } from './repository.js';

const form: FormDefinition = {
  id: 'f1',
  name: 'Form',
  status: 'draft',
  schemaVersion: FORM_SCHEMA_VERSION,
  createdAt: '',
  updatedAt: '',
  pages: [createPage('Page')],
  elements: {},
};

/** An in-memory database with user `u1`. */
async function openDb(): Promise<DataSource> {
  const ds = await new DataSource({
    type: 'better-sqlite3',
    database: ':memory:',
    entities: [UserEntity, SessionEntity, FormEntity, SubmissionEntity, SubmissionFileEntity],
    migrations,
  }).initialize();
  await ds.runMigrations();
  await ds.query(`INSERT INTO users VALUES ('u1', 'a@b.c', 'hash', 'admin', 'now')`);
  return ds;
}

describe('Repository users and sessions', () => {
  let ds: DataSource;
  let repository: Repository;

  beforeEach(async () => {
    ds = await openDb();
    repository = new Repository(ds);
  });

  afterEach(async () => {
    await ds.destroy();
  });

  it('finds the user of an unexpired session only', async () => {
    await repository.createSession('live', 'u1', new Date(Date.now() + 60_000).toISOString());
    await repository.createSession('old', 'u1', new Date(Date.now() - 60_000).toISOString());

    expect((await repository.userBySession('live'))?.id).toBe('u1');
    expect(await repository.userBySession('old')).toBeNull();
    expect(await repository.userBySession('unknown')).toBeNull();
  });

  it('counts users', async () => {
    expect(await repository.userCount()).toBe(1);
  });

  it('deletes a user with their forms, submissions, files and sessions', async () => {
    await repository.saveForm('u1', form);
    const file = { id: 'file-1', name: 'a.txt', mimeType: 'text/plain', size: 2 };
    await repository.addSubmission(
      { id: 's1', formId: 'f1', submittedAt: 'now', durationMs: 0, values: { q: [file] } },
      [{ ...file, data: Buffer.from('hi') }],
    );
    expect(await ds.getRepository(SubmissionFileEntity).count()).toBe(1);
    await repository.createSession('t', 'u1', new Date(Date.now() + 60_000).toISOString());

    await repository.deleteUserWithData('u1');

    expect(await repository.userById('u1')).toBeNull();
    expect(await repository.form('f1')).toBeNull();
    expect(await ds.getRepository(SubmissionEntity).count()).toBe(0);
    expect(await ds.getRepository(SubmissionFileEntity).count()).toBe(0);
    expect(await ds.getRepository(SessionEntity).count()).toBe(0);
  });
});

describe('Repository form loading', () => {
  let ds: DataSource;
  let repository: Repository;

  beforeEach(async () => {
    ds = await openDb();
    repository = new Repository(ds);
  });

  afterEach(async () => {
    await ds.destroy();
  });

  it('loads a stored form with its owner id on both load paths', async () => {
    await repository.saveForm('u1', { ...form, status: 'published' });

    expect((await repository.form('f1'))?.ownerId).toBe('u1');
    expect(await repository.ownedForm('f1')).toMatchObject({ ownerId: 'u1', owner: { id: 'u1' } });
  });

  it('loads a stored document without status as a draft on both load paths', async () => {
    const legacy: Partial<FormDefinition> = { ...form };
    delete legacy.status;
    await ds.getRepository(FormEntity).insert({
      id: 'f1',
      ownerId: 'u1',
      document: JSON.stringify(legacy),
      createdAt: 'now',
      updatedAt: 'now',
    });

    expect((await repository.form('f1'))?.form.status).toBe('draft');
    expect((await repository.ownedForm('f1'))?.status).toBe('draft');
  });
});

describe('Repository.submissions', () => {
  let ds: DataSource;
  let repository: Repository;

  const add = (id: string, submittedAt: string, formId = 'f1') =>
    repository.addSubmission({ id, formId, submittedAt, durationMs: 0, values: {} });

  /** The ids on the page of two after `next`, and the cursor of the one after that. */
  const page = async (next?: string) => {
    const query = submissionsQuerySchema.parse({ limit: '2', cursor: next });
    const result = await repository.submissions('f1', query);
    return { ids: result.items.map((s) => s.id), next: result.next, total: result.total };
  };

  beforeEach(async () => {
    ds = await openDb();
    repository = new Repository(ds);
    await repository.saveForm('u1', form);
    await repository.saveForm('u1', { ...form, id: 'f2' });
    await add('other', '2026-01-02T00:00:00.000Z', 'f2');
  });

  afterEach(async () => {
    await ds.destroy();
  });

  it('pages newest first, also through submissions of the same time', async () => {
    await add('old', '2026-01-01T00:00:00.000Z');
    for (const id of ['b', 'c', 'a']) await add(id, '2026-01-02T00:00:00.000Z');
    await add('new', '2026-01-03T00:00:00.000Z');

    const first = await page();
    const second = await page(first.next);
    const third = await page(second.next);

    expect([first.ids, second.ids, third.ids]).toEqual([['new', 'c'], ['b', 'a'], ['old']]);
    expect(third.next).toBeUndefined();
    expect(first.total).toBe(5);
  });

  it('continues in place after submissions were added and the last listed one deleted', async () => {
    for (const day of [1, 2, 3]) await add(`s${day}`, `2026-01-0${day}T00:00:00.000Z`);
    const first = await page();
    await add('s4', '2026-01-04T00:00:00.000Z');
    await repository.deleteSubmission('f1', 's2');

    expect(first.ids).toEqual(['s3', 's2']);
    expect(await page(first.next)).toEqual({ ids: ['s1'], next: undefined, total: 3 });
  });

  it('gives no next page when the last one is full', async () => {
    for (const day of [1, 2]) await add(`s${day}`, `2026-01-0${day}T00:00:00.000Z`);

    expect(await page()).toEqual({ ids: ['s2', 's1'], next: undefined, total: 2 });
  });
});

describe('Repository.saveForm with a revision', () => {
  let ds: DataSource;
  let repository: Repository;

  beforeEach(async () => {
    ds = await openDb();
    repository = new Repository(ds);
    await repository.saveForm('u1', form);
  });

  afterEach(async () => {
    await ds.destroy();
  });

  it('saves while the form is unchanged and advances the revision', async () => {
    const loaded = await repository.form('f1');
    await repository.saveForm('u1', { ...loaded!.form, name: 'Renamed' }, loaded!.revision);

    const after = await repository.form('f1');
    expect(after?.form.name).toBe('Renamed');
    expect(after?.revision).not.toBe(loaded!.revision);
  });

  it('rejects a write based on a stale load with 409 and keeps the newer one', async () => {
    const first = await repository.form('f1');
    const second = await repository.form('f1');
    await repository.saveForm('u1', { ...first!.form, name: 'First' }, first!.revision);

    await expect(
      repository.saveForm('u1', { ...second!.form, name: 'Second' }, second!.revision),
    ).rejects.toBeInstanceOf(ConflictException);
    expect((await repository.form('f1'))?.form.name).toBe('First');
  });
});
