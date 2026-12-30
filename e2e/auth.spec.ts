import { expect, test } from './fixtures';
import { PASSWORD, USERNAME, login } from './helpers';

test('guards editor routes and signs in with the editor password', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel('Email address', { exact: true }).fill(USERNAME);

  await page.getByLabel('Password', { exact: true }).fill('wrong-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Login failed. Check your credentials.')).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);

  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((url) => url.pathname === '/');

  await expect(page.getByRole('heading', { name: 'Forms', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});

test('keeps forms readable after reload while the session lasts', async ({ page }) => {
  await login(page);
  await expect(page.getByRole('heading', { name: 'Forms', exact: true })).toBeVisible();

  await page.reload();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: 'Forms', exact: true })).toBeVisible();
});

test('keeps the session out of reach of scripts and ends it on logout', async ({
  page,
  context,
}) => {
  await login(page);
  const session = (await context.cookies()).find((cookie) => cookie.name === 'formmaker_session');
  expect(session).toMatchObject({ httpOnly: true, sameSite: 'Strict' });
  const readable = await page.evaluate(() =>
    [document.cookie, ...Object.values(sessionStorage), ...Object.values(localStorage)].join(),
  );
  expect(readable).not.toContain(session?.value);

  // Another tab shares the session.
  const tab = await context.newPage();
  await tab.goto('/account');
  await expect(tab.getByRole('heading', { name: 'My account', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect
    .poll(async () => (await context.cookies()).map((cookie) => cookie.name))
    .not.toContain('formmaker_session');
  await tab.reload();
  await expect(tab).toHaveURL(/\/login$/);
});

test('stays signed in with a message when the logout does not reach the server', async ({
  page,
}) => {
  await login(page);
  await page.route('**/api/auth/logout', (route) => route.abort());

  await page.getByRole('button', { name: 'Log out' }).click();

  await expect(page.getByText('Logging out failed. You are still signed in.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Forms', exact: true })).toBeVisible();
});
