import type { CookieOptions, Request, Response } from 'express';

const SESSION_COOKIE = 'formmaker_session';

/** How long a session, and with it the cookie, lasts. */
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

/** `Secure` unless `COOKIE_SECURE=false`, which plain-http setups other than localhost need. */
function cookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.COOKIE_SECURE?.trim().toLowerCase() !== 'false',
    path: '/api',
  };
}

export function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(), maxAge: SESSION_TTL_MS });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE, cookieOptions());
}

/** The request's session token. Tokens are base64url, so the value needs no decoding. */
export function sessionToken(req: Request): string | undefined {
  const prefix = `${SESSION_COOKIE}=`;
  return req.headers.cookie
    ?.split(';')
    .map((pair) => pair.trim())
    .find((pair) => pair.startsWith(prefix))
    ?.slice(prefix.length);
}
