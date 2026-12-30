import { computed, Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import type { PublicUser } from '@shared/model/user.model';
import { sessionSchema } from '@shared/schemas';
import { clearApiCache } from '../state/api-cache';
import { ApiClient } from '../state/api-client';
import { ApiError } from '../state/api-error';

/**
 * The signed-in user. The session itself is an HttpOnly cookie that scripts can't read, so
 * after a page load only the server knows whether there is one: see `restore`.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  readonly user = signal<PublicUser | null>(null);
  readonly authenticated = computed(() => this.user() !== null);
  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);
  private restoring?: Promise<void>;

  /**
   * Picks up the session of the cookie, if there is one. Asks the server each time while
   * signed out, so a login in another tab counts; concurrent calls share one request.
   */
  restore(): Promise<void> {
    if (this.authenticated()) return Promise.resolve();
    return (this.restoring ??= this.loadSession().finally(() => (this.restoring = undefined)));
  }

  /** Validate editor credentials against the server. */
  async login(email: string, password: string): Promise<boolean> {
    try {
      const user = await requestLogin(email, password);
      if (!user) return false;
      clearApiCache();
      this.user.set(user);
      return true;
    } catch {
      return false;
    }
  }

  /** Create an editor account and immediately start its session. */
  async register(email: string, password: string): Promise<'ok' | 'failed' | 'disabled'> {
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      if (res.status === 403) return 'disabled';
      if (!res.ok) return 'failed';
      return (await this.login(email, password)) ? 'ok' : 'failed';
    } catch {
      return 'failed';
    }
  }

  /**
   * Ends the session. Only the server can remove the cookie, so this throws and stays signed
   * in when the request fails, unless the session had already ended (401).
   */
  async logout(): Promise<void> {
    try {
      await this.api.request(undefined, '/api/auth/logout', { method: 'POST' });
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) throw error;
    }
    await this.expireSession();
  }

  /** Forgets the user of a session that has ended on the server. */
  async expireSession(): Promise<void> {
    if (!this.authenticated()) return;
    clearApiCache();
    this.user.set(null);
    if (!this.router.url.startsWith('/runner')) await this.router.navigate(['/login']);
  }

  private async loadSession(): Promise<void> {
    try {
      const { user } = await this.api.request(sessionSchema, '/api/auth/session');
      // A login that finished in the meantime is newer than this answer.
      if (!this.authenticated()) this.user.set(user);
    } catch {
      // Stays signed out; the next guarded navigation asks again.
    }
  }
}

async function requestLogin(email: string, password: string): Promise<PublicUser | null> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password, ...(email ? { email } : {}) }),
  });
  if (!res.ok) return null;
  return sessionSchema.parse(await res.json()).user;
}
