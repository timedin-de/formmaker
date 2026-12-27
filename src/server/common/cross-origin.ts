import type { NextFunction, Request, RequestHandler, Response } from 'express';

const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'];

/**
 * Rejects state-changing requests that a page of another origin sent (CSRF), except those of
 * `trustedOrigins`. The session cookie is `SameSite=Strict`, but that still lets sibling
 * subdomains and other ports of the same host through.
 */
export function rejectCrossOrigin(trustedOrigins: string[]): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    if (SAFE_METHODS.includes(req.method) || isSameOrigin(req)) return next();
    const { origin } = req.headers;
    if (origin && trustedOrigins.includes(origin)) return next();
    res.status(403).json({ error: 'cross-origin request' });
  };
}

function isSameOrigin(req: Request): boolean {
  // Set by the browser and out of reach of scripts, but only sent over https and to localhost.
  const site = req.get('sec-fetch-site');
  if (site) return site === 'same-origin' || site === 'none';

  // Browsers send `Origin` with every state-changing request; without one it is another client.
  const { origin } = req.headers;
  if (!origin) return true;
  return URL.canParse(origin) && new URL(origin).host === req.host;
}
