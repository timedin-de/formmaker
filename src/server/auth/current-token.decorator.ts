import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { tokenHash } from './auth-helper';
import { sessionToken } from './session-cookie';

/** The token used by the authenticated user; only valid on routes behind `AuthGuard`. */
export const CurrentTokenHash = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const token = sessionToken(context.switchToHttp().getRequest<Request>());
    const hashed = token ? tokenHash(token) : undefined;
    if (!hashed) throw new Error('CurrentUser used on a route without AuthGuard');
    return hashed;
  },
);
