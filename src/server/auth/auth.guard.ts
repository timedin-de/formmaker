import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { Repository } from '../repository.js';
import { tokenHash } from './auth-helper.js';
import { sessionToken } from './session-cookie.js';

/** Requires a valid session token and exposes the user as `req.user`. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(Repository) private readonly repository: Repository) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    await requireUser(context, this.repository);
    return true;
  }
}

/**
 * Admits every request; with a valid session token the user is still exposed as `req.user`.
 * Read it with `@OptionalUser()`.
 */
@Injectable()
export class OptionalAuthGuard implements CanActivate {
  constructor(@Inject(Repository) private readonly repository: Repository) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    await sessionUser(context, this.repository);
    return true;
  }
}

/** Requires a valid session token as admin account and exposes the user as `req.user`. */
export class AdminGuard implements CanActivate {
  constructor(@Inject(Repository) private readonly repository: Repository) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user = await requireUser(context, this.repository);
    if (user.role !== 'admin') throw new ForbiddenException({ error: 'insufficient permission' });
    return true;
  }
}

/** Like `sessionUser`, but throws 401 without a valid session. */
async function requireUser(context: ExecutionContext, repository: Repository) {
  const user = await sessionUser(context, repository);
  if (!user) throw new UnauthorizedException({ error: 'authentication required' });
  return user;
}

/** The user of the request's session token, also set as `req.user`; null without one. */
async function sessionUser(context: ExecutionContext, repository: Repository) {
  const req = context.switchToHttp().getRequest<Request>();
  const token = sessionToken(req);
  const user = token ? await repository.userBySession(tokenHash(token)) : null;
  if (user) req.user = user;
  return user;
}
