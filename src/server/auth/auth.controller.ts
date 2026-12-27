import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  Put,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import type * as z from 'zod/mini';
import {
  emailUpdateSchema,
  loginSchema,
  passwordChangeSchema,
  registrationSchema,
  type Session,
} from '../../shared/schemas/index.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { type User } from '../repository.js';
import { publicUser, registrationEnabled } from './auth-helper.js';
import { AuthGuard, OptionalAuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { CurrentTokenHash } from './current-token.decorator.js';
import { CurrentUser, OptionalUser } from './current-user.decorator.js';
import { clearSessionCookie, setSessionCookie } from './session-cookie.js';

@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Post('login')
  @HttpCode(200)
  async login(
    @Body(new ZodValidationPipe(loginSchema)) body: z.infer<typeof loginSchema>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Session> {
    const { token, user } = await this.auth.login(body.email, body.password);
    // Only the cookie carries the token, so scripts never see it.
    setSessionCookie(res, token);
    return { user };
  }

  /** Who is signed in. Unlike `users/me` it answers 200 for anonymous requests too. */
  @Get('session')
  @Header('Cache-Control', 'no-store')
  @UseGuards(OptionalAuthGuard)
  session(@OptionalUser() user: User | undefined): Session {
    return { user: user ? publicUser(user) : null };
  }

  @Post('register')
  @HttpCode(204)
  register(
    @Body(new ZodValidationPipe(registrationSchema)) body: z.infer<typeof registrationSchema>,
  ): Promise<void> {
    if (!registrationEnabled()) {
      throw new ForbiddenException({ error: 'registration disabled' });
    }
    return this.auth.register(body.email, body.password);
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(AuthGuard)
  async logout(
    @CurrentTokenHash() tokenHash: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logout(tokenHash);
    clearSessionCookie(res);
  }

  @Put('password')
  @UseGuards(AuthGuard)
  @HttpCode(204)
  async changePassword(
    @CurrentUser() user: User,
    @CurrentTokenHash() token: string,
    @Body(new ZodValidationPipe(passwordChangeSchema)) body: z.infer<typeof passwordChangeSchema>,
  ) {
    return this.auth.changePassword(user, body.currentPassword, body.newPassword, token);
  }

  @Put('email')
  @UseGuards(AuthGuard)
  @HttpCode(200)
  async changeEmail(
    @CurrentUser() user: User,
    @Body(new ZodValidationPipe(emailUpdateSchema)) body: z.infer<typeof emailUpdateSchema>,
  ) {
    if (await this.auth.changeEmail(user, body.currentPassword, body.email)) {
      return publicUser({ ...user, email: body.email.trim().toLowerCase() });
    }
  }
}
