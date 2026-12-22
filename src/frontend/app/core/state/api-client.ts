import { Injectable, Injector, inject } from '@angular/core';
import type * as z from 'zod/mini';
import { AuthService } from '../auth/auth.service';
import { I18nService } from '../i18n/translation.service';
import { Notifier } from '../notifier';
import { ApiError } from './api-error';

const TOKEN_KEY = 'formmaker.token';
const LOGOUT_PATH = '/api/auth/logout';
/**
 * How long a request may take before it is aborted (unless `init.signal` says otherwise),
 * so one that never gets an answer doesn't hold up what waits for it, e.g. the designer's
 * edits. The abort counts as a passing failure there, so the edit is sent again.
 */
export const REQUEST_TIMEOUT_MS = 30_000;

@Injectable({ providedIn: 'root' })
export class ApiClient {
  // AuthService is resolved lazily: it depends on this client through its repositories.
  private readonly injector = inject(Injector);
  private readonly notifier = inject(Notifier);
  private readonly i18n = inject(I18nService);

  request(schema: undefined, path: string, init?: RequestInit): Promise<undefined>;
  request<T>(schema: z.ZodMiniType<T>, path: string, init?: RequestInit): Promise<T>;
  async request<T>(
    schema: z.ZodMiniType<T> | undefined,
    path: string,
    init?: RequestInit,
  ): Promise<T | undefined> {
    const res = await this.send(path, init);
    if (!schema) return;

    return schema.parse(await res.json());
  }

  /** The body of a file response as it is, instead of JSON. */
  async download(path: string, init?: RequestInit): Promise<Blob> {
    return (await this.send(path, init)).blob();
  }

  /** Sends a request with the session's token; throws an `ApiError` unless it succeeds. */
  private async send(path: string, init?: RequestInit): Promise<Response> {
    const sentToken = sessionStorage.getItem(TOKEN_KEY);
    const res = await fetch(path, {
      ...init,
      signal: init?.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        ...(init?.body ? { 'Content-Type': 'application/json' } : undefined),
        ...(sentToken ? { Authorization: `Bearer ${sentToken}` } : undefined),
      },
    });
    if (!res.ok) throw await this.handleError(res, path, sentToken);
    return res;
  }

  private async handleError(
    res: Response,
    path: string,
    sentToken: string | null,
  ): Promise<ApiError> {
    if (res.status === 429) {
      const message = this.i18n.t('error.rateLimited');
      this.notifier.errorText(message);
      return new ApiError(message, res.status, true);
    }
    // A 401 means the session is no longer valid. Without a token it is not a session
    // problem, and the logout call itself must not recurse into another logout.
    if (
      res.status === 401 &&
      sentToken &&
      sentToken === sessionStorage.getItem(TOKEN_KEY) &&
      path !== LOGOUT_PATH
    )
      await this.injector.get(AuthService).expireSession();
    return await errorFrom(res);
  }
}

async function errorFrom(res: Response): Promise<ApiError> {
  let message = `API ${res.status}`;
  try {
    const body = (await res.json()) as { error?: unknown };
    if (typeof body.error === 'string' && body.error !== '') message = body.error;
  } catch {
    // Non-JSON error body; keep the default message.
  }
  return new ApiError(message, res.status);
}
