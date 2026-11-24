import { TestBed } from '@angular/core/testing';
import { FORM_SCHEMA_VERSION } from '@shared/model';
import type { FormDefinition, FormWithOwner } from '@shared/model/form.model';
import { formDefinitionSchema } from '@shared/schemas/form';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FORM_CACHE_PREFIX, FORMS_CACHE_KEY, writeCache } from './api-cache';
import { ApiClient } from './api-client';
import { ApiError } from './api-error';
import { FormsRepository } from './forms.repository';

function form(id: string, name: string, updatedAt: string): FormWithOwner {
  return { id, name, updatedAt } as FormWithOwner;
}

describe('FormsRepository init', () => {
  const request = vi.fn();
  let repo: FormsRepository;

  beforeEach(() => {
    localStorage.clear();
    request.mockReset();
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: { request } }] });
    repo = TestBed.inject(FormsRepository);
  });

  it('loads the list once while it succeeds', async () => {
    request.mockResolvedValue([form('f1', 'Form', '')]);

    await Promise.all([repo.init(), repo.init()]);
    await repo.init();

    expect(request).toHaveBeenCalledTimes(1);
  });

  it('tries again after the list failed to load', async () => {
    request.mockRejectedValueOnce(new Error('offline'));
    request.mockResolvedValueOnce([form('f1', 'Form', '')]);

    await expect(repo.init()).rejects.toThrow('offline');
    await repo.init();

    expect(request).toHaveBeenCalledTimes(2);
    expect(repo.forms().map((f) => f.name)).toEqual(['Form']);
  });
});

describe('FormsRepository updateForm', () => {
  const request = vi.fn();
  let repo: FormsRepository;

  beforeEach(() => {
    localStorage.clear();
    request.mockReset();
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: { request } }] });
    repo = TestBed.inject(FormsRepository);
  });

  /** Answers the PATCH with `saved` and the list request with `listed`. */
  function respond(saved: FormWithOwner, listed: FormWithOwner[] | Error): void {
    request.mockImplementation((_schema: unknown, url: string) => {
      if (url !== '/api/forms') return Promise.resolve(saved);
      return listed instanceof Error ? Promise.reject(listed) : Promise.resolve(listed);
    });
  }

  it('loads the list before caching it, so other forms stay listed', async () => {
    const saved = form('f1', 'Renamed', '2026-01-02T00:00:00.000Z');
    respond(saved, [form('f1', 'Old', '2026-01-01T00:00:00.000Z'), form('f2', 'Other', '')]);

    await repo.updateForm('f1', { name: 'Renamed' });

    expect(repo.forms().map((f) => f.name)).toEqual(['Renamed', 'Other']);
  });

  it('keeps a later save of the form that the list loaded after the PATCH', async () => {
    const saved = form('f1', 'Renamed', '2026-01-02T00:00:00.000Z');
    respond(saved, [form('f1', 'Renamed again', '2026-01-03T00:00:00.000Z')]);

    await repo.updateForm('f1', { name: 'Renamed' });

    expect(repo.forms().map((f) => f.name)).toEqual(['Renamed again']);
  });

  it('drops the cached form and resolves when only the list fails to load', async () => {
    const key = FORM_CACHE_PREFIX + 'f1';
    writeCache(key, { id: 'f1' });
    const saved = form('f1', 'Renamed', '2026-01-02T00:00:00.000Z');
    respond(saved, new Error('offline'));

    await expect(repo.updateForm('f1', { name: 'Renamed' })).resolves.toBe(saved);

    expect(localStorage.getItem(key)).toBeNull();
    expect(localStorage.getItem(FORMS_CACHE_KEY)).toBeNull();
  });
});

describe('FormsRepository getForm', () => {
  const request = vi.fn();
  const key = FORM_CACHE_PREFIX + 'f1';
  let repo: FormsRepository;

  beforeEach(() => {
    localStorage.clear();
    request.mockReset();
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: { request } }] });
    repo = TestBed.inject(FormsRepository);
  });

  /** A form that passes `formDefinitionSchema`, so `getForm` would serve it from the cache. */
  function cacheableForm(name: string): FormDefinition {
    return formDefinitionSchema.parse({
      id: 'f1',
      name,
      schemaVersion: FORM_SCHEMA_VERSION,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      pages: [{ id: 'p1', title: 'Page', children: [] }],
      elements: {},
    });
  }

  it('serves a cached form without a request', async () => {
    writeCache(key, cacheableForm('Cached'));

    await expect(repo.getForm('f1')).resolves.toMatchObject({ name: 'Cached' });

    expect(request).not.toHaveBeenCalled();
  });

  it('loads a fresh form despite a cached one and caches the answer', async () => {
    const cached = cacheableForm('Cached');
    const current = form('f1', 'Current', '2026-01-02T00:00:00.000Z');
    writeCache(key, cached);
    request.mockResolvedValue(current);

    await expect(repo.getForm('f1', { fresh: true })).resolves.toBe(current);

    expect(request).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(key)).toContain('Current');
  });
});

describe('FormsRepository deletes in a form', () => {
  const request = vi.fn();
  const key = FORM_CACHE_PREFIX + 'f1';
  let repo: FormsRepository;

  beforeEach(() => {
    localStorage.clear();
    request.mockReset();
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: { request } }] });
    repo = TestBed.inject(FormsRepository);
  });

  it.each([
    ['page', () => repo.deletePage('f1', 'p1')],
    ['element', () => repo.deleteElement('f1', 'e1')],
    ['option', () => repo.deleteOption('f1', 'e1', 'o1')],
    ['validation rule', () => repo.deleteValidationRule('f1', 'e1', 'r1')],
  ])('drops the cached form also when deleting a %s fails', async (_, remove) => {
    // E.g. deleted before while the answer got lost.
    const notFound = new ApiError('not found', 404);
    request.mockRejectedValue(notFound);
    writeCache(key, { id: 'f1' });

    await expect(remove()).rejects.toBe(notFound);

    expect(localStorage.getItem(key)).toBeNull();
  });
});
