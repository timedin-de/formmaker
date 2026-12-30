import type { NestExpressApplication } from '@nestjs/platform-express';
import type { FormDefinition, TextElement } from '@shared/model';
import { sessionCookie } from '@test/helper/session';
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';

/** A hand-written form with readable ids: `last` copies and pipes `first`. */
function handWrittenForm(lastDefault: string): unknown {
  const text = (id: string, label: string) => ({
    id,
    type: 'text',
    label,
    required: false,
    readonly: false,
    validations: [],
    defaultValue: null,
  });
  return {
    id: 'mine',
    status: 'published',
    schemaVersion: 2,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    pages: [{ id: 'start', title: 'Start', children: ['first', 'last'] }],
    elements: {
      first: text('first', 'First name'),
      last: {
        ...text('last', 'Last name of {{first}}'),
        defaultValue: { kind: 'expression', expression: lastDefault },
      },
    },
  };
}

describe('POST /api/forms/import', () => {
  let app: NestExpressApplication;
  let base: string;
  let cookie: string;

  const importForm = (form: unknown) =>
    fetch(`${base}/api/forms/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(form),
    });

  beforeAll(async () => {
    process.env.SQLITE_PATH = ':memory:';
    vi.stubEnv('FORMMAKER_PASSWORD', 'formmaker');
    app = await createApp();
    await app.listen(0);
    base = await app.getUrl();
    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'admin@formmaker.local', password: 'formmaker' }),
    });
    cookie = sessionCookie(login);
  });
  afterAll(async () => {
    await app.close();
  });

  it('stores a draft with fresh ids for the form, its pages and its elements', async () => {
    const res = await importForm(handWrittenForm("upper(first) + ' Doe'"));

    expect(res.status).toBe(201);
    const form = (await res.json()) as FormDefinition;
    expect(form.id).not.toBe('mine');
    expect(form.status).toBe('draft');
    expect(form.pages[0].id).toMatch(/^page_/);
    const [firstId, lastId] = form.pages[0].children;
    expect(Object.keys(form.elements)).toEqual([firstId, lastId]);
    expect(firstId).toMatch(/^q_/);
    const last = form.elements[lastId] as TextElement;
    expect(last.label).toBe(`Last name of {{${firstId}}}`);
    expect(last.defaultValue).toEqual({
      kind: 'expression',
      expression: `upper(${firstId}) + ' Doe'`,
    });
  });

  it('rejects a creation date that is none, naming its path', async () => {
    const res = await importForm({
      ...(handWrittenForm('first') as object),
      createdAt: 'whatever',
    });

    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      error: 'invalid request',
      details: [expect.objectContaining({ path: ['createdAt'], message: 'Invalid ISO datetime' })],
    });
  });

  it('rejects a form with an expression it cannot read', async () => {
    const res = await importForm(handWrittenForm('upper(first'));

    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      error: 'invalid request',
      details: [
        expect.objectContaining({ path: ['elements', 'last', 'defaultValue', 'expression'] }),
      ],
    });
  });
});
