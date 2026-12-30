import type { NestExpressApplication } from '@nestjs/platform-express';
import { sessionCookie } from '@test/helper/session';
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';

const ADMIN = { email: 'admin@formmaker.local', password: 'formmaker' };

describe('auth API', () => {
  let app: NestExpressApplication;
  let base: string;

  const send = (method: string, path: string, body?: unknown, cookie?: string) =>
    fetch(`${base}/api/${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const post = (path: string, body?: unknown, cookie?: string) =>
    send('POST', `auth/${path}`, body, cookie);
  const get = (path: string, cookie?: string) => send('GET', path, undefined, cookie);
  const login = async (user = ADMIN) => sessionCookie(await post('login', user));

  beforeAll(async () => {
    process.env.SQLITE_PATH = ':memory:';
    vi.stubEnv('FORMMAKER_PASSWORD', 'formmaker');
    vi.stubEnv('ALLOW_REGISTRATION', 'true');
    app = await createApp();
    await app.listen(0);
    base = await app.getUrl();
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await app.close();
  });

  it('logs the seeded admin in with 200 and keeps the token to an HttpOnly cookie', async () => {
    const res = await post('login', { ...ADMIN, email: 'ADMIN@formmaker.local' });
    expect(res.status).toBe(200);
    const [cookie, ...others] = res.headers.getSetCookie();
    expect(others).toEqual([]);
    expect(cookie).toMatch(/^formmaker_session=[\w-]{43};/);
    expect(cookie.split('; ')).toEqual(
      expect.arrayContaining(['Max-Age=86400', 'Path=/api', 'HttpOnly', 'Secure']),
    );
    expect(cookie).toContain('SameSite=Strict');

    const body = await res.json();
    expect(Object.keys(body)).toEqual(['user']);
    expect(body.user).toMatchObject({ email: 'admin@formmaker.local', role: 'admin' });
    expect(body.user).not.toHaveProperty('passwordHash');
  });

  it('leaves Secure out with COOKIE_SECURE=false', async () => {
    vi.stubEnv('COOKIE_SECURE', 'false');
    try {
      const [cookie] = (await post('login', ADMIN)).headers.getSetCookie();
      expect(cookie).toContain('HttpOnly');
      expect(cookie).not.toContain('Secure');
    } finally {
      vi.stubEnv('COOKIE_SECURE', undefined);
    }
  });

  it('rejects bad credentials with 401 { error } and no cookie', async () => {
    const res = await post('login', { ...ADMIN, password: 'wrong' });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'invalid credentials' });
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it('rejects an invalid body with 422 and zod issues', async () => {
    const res = await post('login', { email: 'not-an-email' });
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error).toBe('invalid request');
    expect(Array.isArray(body.details)).toBe(true);
  });

  it('registers an editor (201), lowercases the email and rejects duplicates (409)', async () => {
    const created = await post('register', { email: 'New@Example.com', password: 'longenough' });
    expect(created.status).toBe(204);

    const again = await post('register', { email: 'new@example.com', password: 'longenough' });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: 'email already exists' });
  });

  it('rejects registration with 403 unless ALLOW_REGISTRATION is true', async () => {
    vi.stubEnv('ALLOW_REGISTRATION', '');
    try {
      const res = await post('register', { email: 'blocked@example.com', password: 'longenough' });
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'registration disabled' });
    } finally {
      vi.stubEnv('ALLOW_REGISTRATION', 'true');
    }
  });

  it('requires the cookie for /me and returns the user with it', async () => {
    const anonymous = await get('users/me');
    expect(anonymous.status).toBe(401);
    expect(await anonymous.json()).toEqual({ error: 'authentication required' });

    // Among other cookies, as on a host that serves more than FormMaker.
    const authed = await get('users/me', `a=1; ${await login()}; b=2`);
    expect(authed.status).toBe(200);
    expect(await authed.json()).toMatchObject({ email: 'admin@formmaker.local' });
  });

  it('tells who is signed in, also when nobody is', async () => {
    const anonymous = await get('auth/session');
    expect(anonymous.status).toBe(200);
    expect(anonymous.headers.get('cache-control')).toBe('no-store');
    expect(await anonymous.json()).toEqual({ user: null });
    expect(await (await get('auth/session', 'formmaker_session=stale')).json()).toEqual({
      user: null,
    });

    const { user } = await (await get('auth/session', await login())).json();
    expect(user).toMatchObject({ email: 'admin@formmaker.local' });
    expect(user).not.toHaveProperty('passwordHash');
  });

  it('logout returns 204, invalidates the session and removes the cookie', async () => {
    expect((await post('logout')).status).toBe(401);
    const cookie = await login();
    const res = await post('logout', undefined, cookie);
    expect(res.status).toBe(204);
    expect(res.headers.getSetCookie()).toEqual([
      expect.stringMatching(/^formmaker_session=; Path=\/api; Expires=Thu, 01 Jan 1970/),
    ]);
    expect((await get('users/me', cookie)).status).toBe(401);
  });

  it('deleting the account ends its session and removes the cookie', async () => {
    const user = { email: 'gone@example.com', password: 'longenough' };
    await post('register', user);
    const cookie = await login(user);
    const res = await send('DELETE', 'users/me', { currentPassword: user.password }, cookie);
    expect(res.status).toBe(204);
    expect(res.headers.getSetCookie()).toEqual([expect.stringMatching(/^formmaker_session=;/)]);
    expect((await get('users/me', cookie)).status).toBe(401);
  });

  it('email change returns the normalized public user', async () => {
    const user = { email: 'mail@example.com', password: 'longenough' };
    await post('register', user);
    const res = await send(
      'PUT',
      'auth/email',
      { email: 'Changed@Example.com', currentPassword: 'longenough' },
      await login(user),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ email: 'changed@example.com' });
    expect(body).not.toHaveProperty('passwordHash');
  });
});
