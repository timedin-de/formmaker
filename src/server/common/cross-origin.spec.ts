import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rejectCrossOrigin } from './cross-origin.js';

describe('rejectCrossOrigin', () => {
  let server: Server;
  let host: string;

  beforeAll(async () => {
    const app = express();
    app.use(rejectCrossOrigin(['https://trusted.example']));
    app.use((_req, res) => {
      res.sendStatus(204);
    });
    await new Promise<void>((resolve) => (server = app.listen(0, '127.0.0.1', () => resolve())));
    host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise((resolve) => server.close(resolve)));

  const status = async (headers: Record<string, string>, method = 'POST') =>
    (await fetch(`http://${host}/`, { method, headers })).status;

  it('accepts requests of the own origin and of clients that are no browsers', async () => {
    expect(await status({})).toBe(204);
    expect(await status({ origin: `http://${host}` })).toBe(204);
    // Behind a proxy that rewrites Host, the browser's own verdict counts.
    expect(await status({ origin: 'https://forms.example', 'sec-fetch-site': 'same-origin' })).toBe(
      204,
    );
  });

  it('rejects other origins, sibling subdomains and other ports included', async () => {
    expect(await status({ origin: 'https://evil.example' })).toBe(403);
    expect(await status({ origin: 'http://127.0.0.1:1' })).toBe(403);
    expect(await status({ origin: 'null' })).toBe(403);
    expect(await status({ 'sec-fetch-site': 'cross-site' })).toBe(403);
    expect(await status({ origin: `http://${host}`, 'sec-fetch-site': 'same-site' })).toBe(403);
    for (const method of ['PUT', 'PATCH', 'DELETE'])
      expect(await status({ origin: 'https://evil.example' }, method)).toBe(403);
  });

  it('accepts trusted origins and requests that change nothing', async () => {
    const trusted = { origin: 'https://trusted.example', 'sec-fetch-site': 'cross-site' };
    expect(await status(trusted)).toBe(204);
    expect(await status({ origin: 'https://evil.example' }, 'GET')).toBe(204);
  });
});
