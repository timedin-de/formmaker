import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router, type UrlTree } from '@angular/router';
import type { PublicUser } from '@shared/model/user.model';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authGuard } from './auth.guard';
import { AuthService } from './auth.service';

function makeUser(overrides: Partial<PublicUser> = {}): PublicUser {
  return {
    id: '1',
    email: 'demo@formmaker.local',
    role: 'editor',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status });

describe('AuthService', () => {
  const fetchMock = vi.fn();
  const loginTree = {} as UrlTree;
  const router = {
    url: '/',
    navigate: vi.fn(() => Promise.resolve(true)),
    createUrlTree: vi.fn(() => loginTree),
  };
  let auth: AuthService;

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    router.url = '/';
    router.navigate.mockClear();
    TestBed.configureTestingModule({
      providers: [
        { provide: Router, useValue: router },
        { provide: MatSnackBar, useValue: { open: vi.fn() } },
      ],
    });
    auth = TestBed.inject(AuthService);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('starts unauthenticated with no user', () => {
    expect(auth.authenticated()).toBe(false);
    expect(auth.user()).toBeNull();
  });

  it('restores the session of the cookie with one request', async () => {
    fetchMock.mockResolvedValue(json({ user: makeUser() }));

    await Promise.all([auth.restore(), auth.restore()]);
    await auth.restore();

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/auth/session');
    expect(auth.authenticated()).toBe(true);
    expect(auth.user()).toEqual(makeUser());
  });

  it('asks again while signed out, e.g. after a failure or a login in another tab', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    await auth.restore();
    expect(auth.authenticated()).toBe(false);

    fetchMock.mockResolvedValueOnce(json({ user: null }));
    await auth.restore();
    expect(auth.authenticated()).toBe(false);

    fetchMock.mockResolvedValueOnce(json({ user: makeUser() }));
    await auth.restore();
    expect(auth.authenticated()).toBe(true);
  });

  it('keeps a login that finished while the session was being restored', async () => {
    let answer!: (res: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const restored = auth.restore();
    fetchMock.mockResolvedValueOnce(json({ user: makeUser() }));
    await auth.login('demo@formmaker.local', 'formmaker');

    answer(json({ user: null }));
    await restored;

    expect(auth.user()).toEqual(makeUser());
  });

  it('the guard waits for the session and sends signed-out users to the login', async () => {
    const guard = () =>
      TestBed.runInInjectionContext(() =>
        authGuard(...([undefined, undefined] as unknown as Parameters<typeof authGuard>)),
      );
    fetchMock.mockResolvedValueOnce(json({ user: null }));
    expect(await guard()).toBe(loginTree);
    expect(router.createUrlTree).toHaveBeenCalledWith(['/login']);

    fetchMock.mockResolvedValueOnce(json({ user: makeUser() }));
    expect(await guard()).toBe(true);
  });

  it('logs in and takes the user from the answer', async () => {
    fetchMock.mockResolvedValue(json({ user: makeUser() }));

    await expect(auth.login('demo@formmaker.local', 'formmaker')).resolves.toBe(true);

    expect(auth.authenticated()).toBe(true);
    expect(auth.user()).toEqual(makeUser());
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      '/api/auth/login',
      expect.objectContaining({
        body: JSON.stringify({ password: 'formmaker', email: 'demo@formmaker.local' }),
      }),
    );
  });

  it('returns false on a failed login request without touching session', async () => {
    fetchMock.mockResolvedValue(json({}, 401));

    await expect(auth.login('demo@formmaker.local', 'formmaker')).resolves.toBe(false);
    expect(auth.authenticated()).toBe(false);
  });

  it('returns false when the login body carries no user', async () => {
    fetchMock.mockResolvedValue(json({}));

    await expect(auth.login('demo@formmaker.local', 'formmaker')).resolves.toBe(false);
  });

  it('registers a new account and signs in', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    fetchMock.mockResolvedValueOnce(json({ user: makeUser({ email: 'new@formmaker.local' }) }));

    await expect(auth.register('new@formmaker.local', 'formmaker')).resolves.toBe('ok');
    expect(auth.user()?.email).toBe('new@formmaker.local');
  });

  it('reports a failed registration', async () => {
    fetchMock.mockResolvedValue(json({}, 409));

    await expect(auth.register('new@formmaker.local', 'formmaker')).resolves.toBe('failed');
    expect(auth.authenticated()).toBe(false);
  });

  it('reports disabled registration on 403', async () => {
    fetchMock.mockResolvedValue(json({}, 403));

    await expect(auth.register('new@formmaker.local', 'formmaker')).resolves.toBe('disabled');
    expect(auth.authenticated()).toBe(false);
  });

  it.each([204, 401])('logout clears the user when the server answers %i', async (status) => {
    auth.user.set(makeUser());
    fetchMock.mockResolvedValue(new Response(null, { status }));

    await auth.logout();

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      '/api/auth/logout',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(auth.authenticated()).toBe(false);
    expect(router.navigate).toHaveBeenCalledWith(['/login']);
  });

  it('stays signed in when the logout fails, as the cookie is still there', async () => {
    auth.user.set(makeUser());
    fetchMock.mockRejectedValue(new TypeError('offline'));

    await expect(auth.logout()).rejects.toThrow('offline');

    expect(auth.authenticated()).toBe(true);
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('expireSession clears the session locally and redirects to the login', async () => {
    auth.user.set(makeUser());

    await auth.expireSession();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(auth.authenticated()).toBe(false);
    expect(router.navigate).toHaveBeenCalledWith(['/login']);
  });

  it('expireSession does not redirect from a public runner route', async () => {
    auth.user.set(makeUser());
    router.url = '/runner/abc';

    await auth.expireSession();

    expect(auth.authenticated()).toBe(false);
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('expireSession is a no-op when not authenticated', async () => {
    await auth.expireSession();

    expect(router.navigate).not.toHaveBeenCalled();
  });
});
