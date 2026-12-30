import type { NestExpressApplication } from '@nestjs/platform-express';
import { brotliCompressSync } from 'node:zlib';
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';

describe('app', () => {
  let app: NestExpressApplication;
  let base: string;

  beforeAll(async () => {
    process.env.SQLITE_PATH = ':memory:';
    vi.stubEnv('FORMMAKER_PASSWORD', 'formmaker');
    app = await createApp();
    await app.listen(0);
    base = await app.getUrl();
  });
  afterAll(async () => {
    await app.close();
  });

  it('serves the Nest health controller under /api', async () => {
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('still serves the legacy Express routes', async () => {
    expect((await fetch(`${base}/api/forms`)).status).toBe(401);
    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'admin@formmaker.local', password: 'formmaker' }),
    });
    expect(login.status).toBe(200);
    expect(await login.json()).toHaveProperty('user');
  });

  it('rejects state-changing requests of other origins', async () => {
    const res = await fetch(`${base}/api/auth/logout`, {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'cross-origin request' });
  });

  it('returns 404 for unknown API paths', async () => {
    expect((await fetch(`${base}/api/nope`)).status).toBe(404);
  });

  it('rejects compressed request bodies without decompressing them', async () => {
    const body = brotliCompressSync(JSON.stringify({ email: 'a@b.c', password: 'x' }));
    const res = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-encoding': 'br' },
      body,
    });
    expect(res.status).toBe(415);
    expect(await res.json()).toHaveProperty('error');
  });

  it('parses JSON bodies only under /api', async () => {
    const post = (p: string) =>
      fetch(`${base}${p}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{not json',
      });
    expect((await post('/api/auth/login')).status).toBe(400);
    expect((await post('/some/asset.js')).status).toBe(404);
  });
});

describe('rate limits', () => {
  let app: NestExpressApplication;
  let base: string;

  beforeAll(async () => {
    process.env.SQLITE_PATH = ':memory:';
    vi.stubEnv('FORMMAKER_PASSWORD', 'formmaker');
    vi.stubEnv('RATELIMIT', '10');
    vi.stubEnv('RATELIMIT_AUTH', '2');
    app = await createApp();
    await app.listen(0);
    base = await app.getUrl();
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await app.close();
  });

  const login = () =>
    fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'admin@formmaker.local', password: 'wrong' }),
    });

  it('applies a stricter limit to login than to the rest of the API', async () => {
    expect((await login()).status).toBe(401);
    expect((await login()).status).toBe(401);
    expect((await login()).status).toBe(429);
    expect((await fetch(`${base}/api/health`)).status).toBe(200);
  });

  it('rejects throttled requests before parsing their body', async () => {
    // Exhaust the login quota (2) here too, so the test also passes when run alone.
    for (let i = 0; i < 2; i++) await login();
    const res = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not json',
    });
    expect(res.status).toBe(429);
  });

  it('does not count requests outside /api', async () => {
    for (let i = 0; i < 10; i++) await fetch(`${base}/some/asset.js`);
    expect((await fetch(`${base}/api/health`)).status).toBe(200);
  });
});
