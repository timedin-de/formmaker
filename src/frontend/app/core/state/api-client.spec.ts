import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import type { PublicUser } from '@shared/model/user.model';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../auth/auth.service';
import { SNACK_TIME_ERROR } from '../consts';
import { I18nService } from '../i18n/translation.service';
import { ApiClient, REQUEST_TIMEOUT_MS } from './api-client';
import { ApiError, apiErrorMessage } from './api-error';

function jsonResponse(body: unknown, status = 200, ok = true): Response {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
  } as Response;
}

function makeUser(): PublicUser {
  return { id: '1', email: 'a@b.c', role: 'editor', createdAt: '2026-01-01T00:00:00.000Z' };
}

describe('api-client request', () => {
  const fetchMock = vi.fn();
  const snack = { open: vi.fn() };
  const auth = {
    user: signal<PublicUser | null>(null),
    expireSession: vi.fn(() => Promise.resolve()),
  };
  let request: ApiClient['request'];

  beforeEach(async () => {
    snack.open.mockReset();
    auth.user.set(null);
    auth.expireSession.mockClear();
    TestBed.configureTestingModule({
      providers: [
        { provide: MatSnackBar, useValue: snack },
        { provide: AuthService, useValue: auth },
      ],
    });
    await TestBed.inject(I18nService).setLang('en', false);
    const client = TestBed.inject(ApiClient);
    request = client.request.bind(client) as ApiClient['request'];
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sets a JSON content type only when a body is sent', async () => {
    await request(undefined, '/api/users/me');
    await request(undefined, '/api/users/me', {
      method: 'PATCH',
      body: JSON.stringify({ email: 'a@b.c' }),
    });

    expect(fetchMock.mock.calls.map(([, init]) => init.headers)).toEqual([
      undefined,
      { 'Content-Type': 'application/json' },
    ]);
  });

  it('aborts a request without an answer after a while, unless the caller passes a signal', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    await request(undefined, '/x');
    expect(timeout).toHaveBeenCalledWith(REQUEST_TIMEOUT_MS);
    expect(fetchMock.mock.calls[0][1]?.signal).toBe(timeout.mock.results[0].value);

    const own = new AbortController().signal;
    await request(undefined, '/x', { signal: own });
    expect(fetchMock.mock.calls[1][1]?.signal).toBe(own);
    timeout.mockRestore();
  });

  it('resolves undefined on a 204 response', async () => {
    fetchMock.mockResolvedValue(jsonResponse(null, 204));
    await expect(request(undefined, '/x')).resolves.toBeUndefined();
  });

  it('downloads a file as it is, with the same errors', async () => {
    const download = (path: string) => TestBed.inject(ApiClient).download(path);
    fetchMock.mockResolvedValue(new Response('content'));

    expect(await (await download('/file')).text()).toBe('content');

    fetchMock.mockResolvedValue(jsonResponse({ error: 'not found' }, 404, false));
    await expect(download('/file')).rejects.toMatchObject({ message: 'not found', status: 404 });
  });

  it('rejects with the server message on a non-2xx JSON response', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: 'email already exists' }, 409, false));
    await expect(request(undefined, '/x')).rejects.toMatchObject({
      name: 'ApiError',
      status: 409,
      message: 'email already exists',
    });
  });

  it('rejects with a generic message when the error body carries no usable text', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}, 500, false));
    await expect(request(undefined, '/x')).rejects.toEqual(new ApiError('API 500', 500));
  });

  it('rejects with a generic message when the error body is not JSON', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 500,
      json: () => Promise.reject(new SyntaxError('Unexpected token')),
    } as unknown as Response);
    await expect(request(undefined, '/x')).rejects.toEqual(new ApiError('API 500', 500));
  });

  it('shows a translated snackbar and rejects on 429', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 429,
      json: () => Promise.reject(new SyntaxError('Too many requests')),
    } as unknown as Response);
    const i18n = TestBed.inject(I18nService);
    const message = i18n.t('error.rateLimited');

    await expect(request(undefined, '/x')).rejects.toEqual(new ApiError(message, 429, true));
    expect(snack.open).toHaveBeenCalledWith(message, i18n.t('common.ok'), {
      duration: SNACK_TIME_ERROR,
    });
    expect(auth.expireSession).not.toHaveBeenCalled();
  });

  it('does not mark errors it did not show a message for as handled', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: 'nope' }, 500, false));

    await expect(request(undefined, '/x')).rejects.toMatchObject({ status: 500, handled: false });
  });

  it('expires the session on 401 while signed in', async () => {
    auth.user.set(makeUser());
    fetchMock.mockResolvedValue(jsonResponse({ error: 'authentication required' }, 401, false));

    await expect(request(undefined, '/x')).rejects.toMatchObject({ status: 401 });
    expect(auth.expireSession).toHaveBeenCalledOnce();
  });

  it('ignores a 401 while signed out', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}, 401, false));

    await expect(request(undefined, '/x')).rejects.toMatchObject({ status: 401 });
    expect(auth.expireSession).not.toHaveBeenCalled();
  });

  it('ignores a 401 of a request sent before a new login', async () => {
    auth.user.set(makeUser());
    let answer!: (res: Response) => void;
    fetchMock.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const sent = request(undefined, '/x');
    auth.user.set(makeUser());
    answer(jsonResponse({}, 401, false));

    await expect(sent).rejects.toMatchObject({ status: 401 });
    expect(auth.expireSession).not.toHaveBeenCalled();
  });

  it('does not recurse when the logout request itself returns 401', async () => {
    auth.user.set(makeUser());
    fetchMock.mockResolvedValue(jsonResponse({}, 401, false));

    await expect(request(undefined, '/api/auth/logout')).rejects.toMatchObject({ status: 401 });
    expect(auth.expireSession).not.toHaveBeenCalled();
  });
});

describe('apiErrorMessage', () => {
  it('prefers the Error message', () => {
    expect(apiErrorMessage(new ApiError('email already exists', 409))).toBe('email already exists');
  });

  it('falls back to a generic message for non-errors', () => {
    expect(apiErrorMessage('boom')).toBe('request failed');
    expect(apiErrorMessage(null)).toBe('request failed');
    expect(apiErrorMessage(new Error(''))).toBe('request failed');
  });
});
