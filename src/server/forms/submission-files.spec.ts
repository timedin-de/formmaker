import type { NestExpressApplication } from '@nestjs/platform-express';
import type { FormDefinition, StoredFileValue, Submission, SubmissionsPage } from '@shared/model';
import { sessionCookie } from '@test/helper/session';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { SubmissionFileEntity } from '../entities/submission-file.js';

const ADMIN = { email: 'admin@formmaker.local', password: 'formmaker' };
const EDITOR = { email: 'editor@example.test', password: 'editor-password' };

const upload = (name: string, content: string | Buffer, mimeType = 'text/plain') => ({
  name,
  // Wrong on purpose: the stored size is that of the content.
  size: 1,
  mimeType,
  dataUrl: `data:${mimeType};base64,${Buffer.from(content).toString('base64')}`,
});

describe('files of submissions', () => {
  let app: NestExpressApplication;
  let base: string;
  let admin: string;
  let editor: string;
  let formId: string;
  let question: string;

  const api = (path: string, method = 'GET', body?: unknown, cookie = admin) =>
    fetch(`${base}/api${path}`, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : undefined),
        ...(cookie ? { cookie } : undefined),
      },
      body: body ? JSON.stringify(body) : undefined,
    });

  const login = async (user: typeof ADMIN): Promise<string> =>
    sessionCookie(await api('/auth/login', 'POST', user, ''));

  /** Submits files as a respondent; gives the submission and its stored files. */
  const submit = async (...files: ReturnType<typeof upload>[]) => {
    const body = { formId, durationMs: 1, values: { [question]: files } };
    const res = await api(`/forms/${formId}/submissions`, 'POST', body, '');
    expect(res.status, await res.clone().text()).toBe(201);
    const submission = (await res.json()) as Submission;
    return { submission, files: submission.values[question] as StoredFileValue[] };
  };

  const fileUrl = (submissionId: string, fileId: string, form = formId) =>
    `/forms/${form}/submissions/${submissionId}/files/${fileId}`;

  const storedFiles = () => app.get(DataSource).getRepository(SubmissionFileEntity).count();

  /** A published form of the user signed in with `cookie`, with one file question. */
  const newForm = async (cookie = admin): Promise<FormDefinition> => {
    const res = await api(
      '/forms/import',
      'POST',
      {
        id: 'f',
        schemaVersion: 2,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        pages: [{ id: 'p', title: 'Page', children: ['upload'] }],
        elements: { upload: { id: 'upload', type: 'file', label: 'Upload', validations: [] } },
      },
      cookie,
    );
    expect(res.status, await res.clone().text()).toBe(201);
    const form = (await res.json()) as FormDefinition;
    await api(`/forms/${form.id}`, 'PATCH', { status: 'published' }, cookie);
    return form;
  };

  beforeAll(async () => {
    vi.stubEnv('SQLITE_PATH', ':memory:');
    vi.stubEnv('FORMMAKER_PASSWORD', ADMIN.password);
    app = await createApp();
    await app.listen(0);
    base = await app.getUrl();
    admin = await login(ADMIN);
    const created = await api('/users', 'POST', { ...EDITOR, role: 'editor' });
    expect(created.ok, await created.clone().text()).toBe(true);
    editor = await login(EDITOR);
  });
  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  beforeEach(async () => {
    await app.get(DataSource).getRepository(SubmissionFileEntity).clear();
    const form = await newForm();
    formId = form.id;
    question = form.pages[0].children[0];
  });

  it('answers and lists submissions with the ids of their files, not their content', async () => {
    const { submission, files } = await submit(upload('a.txt', 'hello'), upload('b.txt', ''));

    expect(files).toEqual([
      { id: expect.any(String), name: 'a.txt', size: 5, mimeType: 'text/plain' },
      { id: expect.any(String), name: 'b.txt', size: 0, mimeType: 'text/plain' },
    ]);
    const listed = await (await api(`/forms/${formId}/submissions`)).text();
    expect(listed).not.toContain('dataUrl');
    expect((JSON.parse(listed) as SubmissionsPage).items[0]).toMatchObject({
      id: submission.id,
      values: { [question]: files },
    });
  });

  it('lists submissions page by page', async () => {
    const sent = [await submit(), await submit(), await submit()].map((s) => s.submission.id);
    const list = async (query: string) => {
      const res = await api(`/forms/${formId}/submissions?${query}`);
      expect(res.status, await res.clone().text()).toBe(200);
      return (await res.json()) as SubmissionsPage;
    };

    const first = await list('limit=2');
    expect(first).toMatchObject({ total: 3, next: expect.any(String) });
    const second = await list(`limit=2&cursor=${encodeURIComponent(first.next!)}`);
    expect(second).toMatchObject({ total: 3 });
    expect(second).not.toHaveProperty('next');
    const listed = [...first.items, ...second.items].map((s) => s.id);
    expect(listed.sort()).toEqual(sent.sort());
  });

  it.each(['limit=0', 'limit=501', 'limit=1.5', 'limit=x', 'cursor=x'])(
    'rejects a listing with %s',
    async (query) => {
      expect((await api(`/forms/${formId}/submissions?${query}`)).status).toBe(422);
    },
  );

  it('rejects a file without valid content', async () => {
    for (const dataUrl of [undefined, 'data:text/plain,hello', 'https://example.com/a.txt']) {
      const values = { [question]: [{ ...upload('a.txt', ''), dataUrl }] };
      const body = { formId, durationMs: 1, values };
      expect((await api(`/forms/${formId}/submissions`, 'POST', body, '')).status).toBe(422);
    }
    expect(await storedFiles()).toBe(0);
  });

  it('downloads a file byte for byte', async () => {
    const content = Buffer.from(Array.from({ length: 1024 }, (_, i) => i % 256));
    const { submission, files } = await submit(upload('Größe "1".png', content, 'image/png'));

    const res = await api(fileUrl(submission.id, files[0].id));

    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(content)).toBe(true);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('content-length')).toBe('1024');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    const disposition = res.headers.get('content-disposition');
    expect(disposition).toMatch(/^attachment;/);
    expect(disposition).toContain("filename*=UTF-8''Gr%C3%B6%C3%9Fe");
  });

  it('sends a file whose type is no valid header as plain bytes', async () => {
    const file = { ...upload('a.html', '<p>'), mimeType: 'text/html\r\nX-Evil: 1' };
    const { submission, files } = await submit(file);

    const res = await api(fileUrl(submission.id, files[0].id));

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    expect(res.headers.get('x-evil')).toBeNull();
  });

  it('gives files only to those who may manage the form', async () => {
    const { submission, files } = await submit(upload('a.txt', 'secret'));
    const url = fileUrl(submission.id, files[0].id);

    expect((await api(url, 'GET', undefined, '')).status).toBe(401);
    expect((await api(url, 'GET', undefined, editor)).status).toBe(403);
    // Not through a form of their own either.
    const own = await newForm(editor);
    const viaOwn = fileUrl(submission.id, files[0].id, own.id);
    expect((await api(viaOwn, 'GET', undefined, editor)).status).toBe(404);
  });

  it('answers 404 for an unknown file and one of another submission', async () => {
    const first = await submit(upload('a.txt', 'a'));
    const second = await submit(upload('b.txt', 'b'));

    expect((await api(fileUrl(first.submission.id, 'unknown'))).status).toBe(404);
    expect((await api(fileUrl(first.submission.id, second.files[0].id))).status).toBe(404);
  });

  it('deletes files with their submission, all submissions and the form', async () => {
    const first = await submit(upload('a.txt', 'a'));
    await submit(upload('b.txt', 'b'), upload('c.txt', 'c'));
    expect(await storedFiles()).toBe(3);

    await api(`/forms/${formId}/submissions/${first.submission.id}`, 'DELETE');
    expect(await storedFiles()).toBe(2);
    await api(`/forms/${formId}/submissions`, 'DELETE');
    expect(await storedFiles()).toBe(0);

    await submit(upload('d.txt', 'd'));
    await api(`/forms/${formId}`, 'DELETE');
    expect(await storedFiles()).toBe(0);
  });

  it('stores submissions sent at the same time', async () => {
    const sent = await Promise.all(
      Array.from({ length: 10 }, (_, i) => submit(upload(`${i}.txt`, `content ${i}`))),
    );

    const page = (await (await api(`/forms/${formId}/submissions`)).json()) as SubmissionsPage;
    expect(page.items).toHaveLength(10);
    for (const [i, { submission, files }] of sent.entries()) {
      const res = await api(fileUrl(submission.id, files[0].id));
      expect(await res.text()).toBe(`content ${i}`);
    }
  });
});
