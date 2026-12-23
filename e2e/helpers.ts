import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { dict } from '@shared/helper';

/** Editor password; matches `DEFAULT_PASSWORD` in src/server/auth.ts. */
export const USERNAME = 'admin@formmaker.local';
export const PASSWORD = 'formmaker';

export function uniqueName(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}`;
}

export function uuid(): string {
  return crypto.randomUUID();
}

/** A question id the form schema accepts, built like `elementId('q')` in src/shared/model/ids.ts. */
export function elementId(): string {
  return `q_${uuid().replaceAll('-', '')}`;
}

/** Sign in through the UI (also covers the guard > login redirect). */
export async function login(page: Page, password = PASSWORD): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email address', { exact: true }).fill(USERNAME);

  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((url) => url.pathname === '/');
}

/** Start deleting the form of a landing-page card (Delete sits in its "More actions" menu). */
export async function clickDelete(card: Locator): Promise<void> {
  await card.getByRole('button', { name: 'More actions' }).click();
  await card.page().getByRole('menuitem', { name: 'Delete' }).click();
  // The closing menu still owns Escape until its exit animation ends.
  await expect(card.page().getByRole('menu')).toBeHidden();
}

export interface ApiSession {
  request: APIRequestContext;
  token: string;
}

/** Obtain an editor token over the API. */
export async function loginApi(request: APIRequestContext): Promise<ApiSession> {
  const res = await request.post('/api/auth/login', {
    data: { email: USERNAME, password: PASSWORD },
  });
  expect(res.ok()).toBeTruthy();
  const body = (await res.json()) as { token?: string };
  expect(body.token).toBeTruthy();
  return { request, token: body.token as string };
}

function editorHeaders(session: ApiSession): Record<string, string> {
  return { Authorization: `Bearer ${session.token}` };
}

/** A seeded form as stored: its id and the stored id of each seeded page and element id. */
export interface ImportedForm {
  id: string;
  ids: Record<string, string>;
}

/**
 * Imports `form` and publishes it (imports start as drafts), so the public runner can open it.
 * With `publish: false` it stays a draft. The import gives pages and elements fresh ids, so
 * tests that address them later look the stored id up in `ids` by the seeded one.
 */
export async function importForm(
  session: ApiSession,
  form: unknown,
  { publish = true } = {},
): Promise<ImportedForm> {
  const res = await session.request.post('/api/forms/import', {
    headers: editorHeaders(session),
    data: form,
  });
  expect(res.ok(), await res.text()).toBeTruthy();
  const stored = (await res.json()) as StoredForm & { id: string };
  const ids = storedIds(form as StoredForm, stored);
  if (publish) {
    const published = await session.request.patch(`/api/forms/${stored.id}`, {
      headers: editorHeaders(session),
      data: { status: 'published' },
    });
    expect(published.ok(), await published.text()).toBeTruthy();
  }
  return { id: stored.id, ids };
}

/** Like `importForm`, for tests that only need the id of the form. */
export async function createForm(
  session: ApiSession,
  form: unknown,
  options: { publish?: boolean } = {},
): Promise<string> {
  return (await importForm(session, form, options)).id;
}

/** `values` keyed by seeded element ids, re-keyed by the stored ids (see `importForm`). */
export function storedValues(
  values: Record<string, unknown>,
  ids: Record<string, string>,
): Record<string, unknown> {
  return Object.fromEntries(Object.entries(values).map(([id, value]) => [ids[id] ?? id, value]));
}

/** Pairs each seeded page and element id with the stored one, by their place in the tree. */
function storedIds(seeded: StoredForm, stored: StoredForm): Record<string, string> {
  const ids = dict<string>();
  const pair = (from: string[], to: string[]): void => {
    from.forEach((id, index) => {
      ids[id] = to[index];
      const children = seeded.elements[id]?.children;
      if (children) pair(children, stored.elements[to[index]].children ?? []);
    });
  };
  seeded.pages.forEach((page, index) => {
    ids[page.id] = stored.pages[index].id;
    pair(page.children, stored.pages[index].children);
  });
  return ids;
}

export async function addSubmission(
  session: ApiSession,
  formId: string,
  values: Record<string, unknown>,
): Promise<void> {
  const res = await session.request.post(`/api/forms/${formId}/submissions`, {
    data: { formId, durationMs: 83_000, values },
  });
  expect(res.ok(), await res.text()).toBeTruthy();
}

interface SubmissionsPage {
  items: { values: Record<string, unknown> }[];
  total: number;
}

async function submissionsPage(session: ApiSession, formId: string): Promise<SubmissionsPage> {
  const res = await session.request.get(`/api/forms/${formId}/submissions`, {
    headers: editorHeaders(session),
  });
  expect(res.ok()).toBeTruthy();
  return (await res.json()) as SubmissionsPage;
}

/** The newest submissions of a form, as many as one page of the listing holds. */
export async function getSubmissions(
  session: ApiSession,
  formId: string,
): Promise<SubmissionsPage['items']> {
  return (await submissionsPage(session, formId)).items;
}

export async function countSubmissions(session: ApiSession, formId: string): Promise<number> {
  return (await submissionsPage(session, formId)).total;
}

/**
 * Makes the results page get only the newest submission at first, so it offers to load more
 * without a form with a full page of them.
 */
export async function shortenFirstPage(page: Page, formId: string): Promise<void> {
  const url = `/api/forms/${formId}/submissions`;
  await page.route(`**${url}`, (route) =>
    route.request().method() === 'GET'
      ? route.continue({ url: `${route.request().url()}?limit=1` })
      : route.continue(),
  );
}

/** An element of a stored form; type-specific props stay `unknown` unless typed below. */
export interface StoredElement {
  id: string;
  label: string;
  children?: string[];
  options?: { id: string; label: string }[];
  defaultValue?: unknown;
  enabledWhen?: unknown;
  [key: string]: unknown;
}

/** Structural view of a stored form, enough to assert element order and references. */
export interface StoredForm {
  pages: { id: string; children: string[] }[];
  elements: Record<string, StoredElement>;
}

export async function getForm(session: ApiSession, formId: string): Promise<StoredForm> {
  const res = await session.request.get(`/api/forms/${formId}`, {
    headers: editorHeaders(session),
  });
  expect(res.ok()).toBeTruthy();
  return (await res.json()) as StoredForm;
}

export async function deleteForm(session: ApiSession, formId: string): Promise<void> {
  await session.request.delete(`/api/forms/${formId}`, { headers: editorHeaders(session) });
  await session.request.delete(`/api/forms/${formId}/submissions`, {
    headers: editorHeaders(session),
  });
}

const EMPTY_GROUP = { logic: 'all', conditions: [], groups: [] } as const;

export type SeedElement = Record<string, unknown> & { id: string };

/** A single-condition group that is satisfied when `fieldId` equals `value`. */
export function showWhen(fieldId: string, value: string): Record<string, unknown> {
  return {
    logic: 'all',
    conditions: [{ fieldId, operator: 'eq', operand: { kind: 'literal', value } }],
    groups: [],
  };
}

export interface SeedPage {
  title: string;
  subtitle?: string;
  children: string[];
}

/**
 * Minimal but valid FormDefinition payload for POST /api/forms. Pages and groups reference
 * their children by id; `elements` holds every element of the form.
 */
export function makeForm(
  name: string,
  pages: SeedPage[],
  elements: SeedElement[] = [],
): Record<string, unknown> {
  const now = new Date().toISOString();
  return {
    id: uuid(),
    name,
    schemaVersion: 2,
    createdAt: now,
    updatedAt: now,
    pages: pages.map((page) => ({
      id: uuid(),
      title: page.title,
      subtitle: page.subtitle ?? '',
      enabledWhen: EMPTY_GROUP,
      children: page.children,
    })),
    elements: Object.fromEntries(elements.map((el) => [el.id, el])),
  };
}

export function seedField(type: string, id: string, label: string): SeedElement {
  return {
    id,
    type,
    label,
    width: 1,
    enabledWhen: EMPTY_GROUP,
    ...(type === 'text' ? { inputType: 'text' } : {}),
  };
}

export function seedGroup(id: string, label: string, children: string[]): SeedElement {
  return {
    id,
    type: 'group',
    label,
    width: 1,
    enabledWhen: EMPTY_GROUP,
    children,
  };
}
