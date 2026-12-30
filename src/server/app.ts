import { NestFactory } from '@nestjs/core';
import { ExpressAdapter, type NestExpressApplication } from '@nestjs/platform-express';
import cors from 'cors';
import type { NextFunction, Request, Response } from 'express';
import express from 'express';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AppModule } from './app.module.js';
import { AuthService } from './auth/auth.service';
import { ApiExceptionFilter } from './common/api-exception.filter.js';
import { rejectCrossOrigin } from './common/cross-origin.js';
import { useRe2Regex } from './common/re2-regex.js';
import { staticCacheControl } from './common/static-cache.js';

/** http-errors shape (body-parser): `expose` marks a 4xx whose message is safe to return. */
function isExposedHttpError(error: unknown): error is { status: number; message: string } {
  return (
    error instanceof Error &&
    'expose' in error &&
    error.expose === true &&
    'status' in error &&
    typeof error.status === 'number'
  );
}

/**
 * Nest app wrapping the Express instance. Routes not yet ported to Nest
 * controllers stay as Express routers mounted below; port them one module at a
 * time. Registration order matters: everything added to `app` before
 * `nest.init()` runs ahead of Nest's routes and of Nest's own 404 handler.
 */
export async function createApp(): Promise<NestExpressApplication> {
  useRe2Regex();

  const app = express();
  app.disable('x-powered-by');
  const corsOrigins = (process.env.CORS_ORIGIN ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  app.use(cors({ origin: corsOrigins.length ? corsOrigins : false }));
  app.use((_req, res, next) => {
    res.setHeader('X-Request-Id', crypto.randomUUID());
    next();
  });

  const tp = process.env.TRUST_PROXY;
  if (tp) app.set('trust proxy', /^\d+$/.test(tp) ? Number(tp) : tp || false);

  const parsedLimit = parseInt(process.env.RATELIMIT ?? '');
  const parsedAuthLimit = parseInt(process.env.RATELIMIT_AUTH ?? '');

  // Only the API is limited; static assets and icons must not use up the quota.
  const rateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: parsedLimit >= 1 ? parsedLimit : 300,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use('/api', rateLimiter);

  // Stricter budget against credential stuffing and mass registration.
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: parsedAuthLimit >= 1 ? parsedAuthLimit : 20,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use(['/api/auth/login', '/api/auth/register'], authLimiter);

  app.use('/api', rejectCrossOrigin(corsOrigins));

  // Body parsing stays here (Nest's parser is disabled) so the 50mb limit covers all API routes.
  // Scoped to /api: static assets and the SPA fallback never read a body. Registered after the
  // rate limiters so throttled clients get a 429 before their body is read.
  // inflate: false rejects compressed bodies (415) so untrusted input never reaches zlib/Brotli
  // pre-auth (CVE-2026-111497) and the limit applies to the bytes actually received.
  app.use('/api', express.json({ limit: '50mb', inflate: false }));

  const nest = await NestFactory.create<NestExpressApplication>(
    AppModule,
    new ExpressAdapter(app),
    {
      bodyParser: false,
      logger: ['error', 'warn'],
    },
  );
  nest.setGlobalPrefix('api');
  nest.useGlobalFilters(new ApiExceptionFilter());
  const authService = nest.get(AuthService);
  await authService.ensureInitialAdmin();

  const dist = path.resolve('dist/form-maker/browser');
  if (fs.existsSync(dist)) {
    const isApiPath = (p: string): boolean => p === '/api' || p.startsWith('/api/');
    // Mounted ahead of Nest, so skip /api: otherwise every API request stats the filesystem first.
    const serveStatic = express.static(dist, {
      setHeaders: (res, file) =>
        res.setHeader('Cache-Control', staticCacheControl(path.relative(dist, file))),
    });
    app.use(function staticAssets(req: Request, res: Response, next: NextFunction) {
      if (isApiPath(req.path)) return next();
      serveStatic(req, res, next);
    });
    app.use(function spaFallback(req: Request, res: Response, next: NextFunction) {
      if (req.method !== 'GET' || isApiPath(req.path)) return next();
      res.setHeader('Cache-Control', staticCacheControl('index.html'));
      res.sendFile(path.join(dist, 'index.html'));
    });
  }
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    // body-parser errors (400 malformed JSON, 413 too large, 415 encoding) are client errors.
    if (isExposedHttpError(error)) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    console.error('Unhandled Server Error', error);

    const code =
      typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
    res
      .status(code === 'SQLITE_CONSTRAINT_PRIMARYKEY' ? 409 : 500)
      .json({ error: 'internal server error' });
  });

  await nest.init();
  return nest;
}
