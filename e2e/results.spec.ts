import { readFileSync } from 'node:fs';
import { expect, test } from './fixtures';
import {
  addSubmission,
  countSubmissions,
  createForm,
  deleteForm,
  elementId,
  importForm,
  login,
  loginApi,
  makeForm,
  seedField,
  shortenFirstPage,
  storedValues,
  uniqueName,
  type ApiSession,
} from './helpers';

let session: ApiSession;
let formId: string;

test.beforeEach(async ({ request }) => {
  session = await loginApi(request);
  formId = await createForm(session, makeForm(uniqueName('results'), []));
  await addSubmission(session, formId, {});
  await addSubmission(session, formId, {});
});

test.afterEach(async () => {
  await deleteForm(session, formId);
});

test('downloads an uploaded file', async ({ page }) => {
  const upload = seedField('file', elementId(), 'Documents');
  const { id, ids } = await importForm(
    session,
    makeForm(uniqueName('files'), [{ title: 'Files', children: [upload.id] }], [upload]),
  );
  try {
    const file = (name: string, content: string) => ({
      name,
      size: content.length,
      mimeType: 'text/plain',
      dataUrl: `data:text/plain;base64,${Buffer.from(content).toString('base64')}`,
    });
    const answers = { [upload.id]: [file('a.txt', 'first'), file('b.txt', 'second')] };
    await addSubmission(session, id, storedValues(answers, ids));

    await login(page);
    await page.goto(`/results/${id}`);
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download b.txt' }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe('b.txt');
    expect(readFileSync(await download.path(), 'utf8')).toBe('second');

    await page.route('**/files/*', (route) => route.fulfill({ status: 404, json: {} }));
    await page.getByRole('button', { name: 'Download a.txt' }).click();
    await expect(page.getByText('The file could not be downloaded')).toBeVisible();
  } finally {
    await deleteForm(session, id);
  }
});

test('deletes a submission only after confirming', async ({ page }) => {
  await login(page);
  await page.goto(`/results/${formId}`);
  const cards = page.locator('.submission-card');
  await expect(cards).toHaveCount(2);

  await cards.first().getByRole('button', { name: 'Delete submission' }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Delete submission?' });
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();

  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(cards).toHaveCount(2);
  expect(await countSubmissions(session, formId)).toBe(2);

  await cards.first().getByRole('button', { name: 'Delete submission' }).click();
  await dialog.getByRole('button', { name: 'Delete submission' }).click();
  await expect(cards).toHaveCount(1);
  expect(await countSubmissions(session, formId)).toBe(1);
});

test('loads more submissions on demand, and all of them for an export', async ({ page }) => {
  const question = seedField('text', elementId(), 'Name');
  const { id, ids } = await importForm(
    session,
    makeForm(uniqueName('more'), [{ title: 'Page', children: [question.id] }], [question]),
  );
  try {
    const names = ['Ada', 'Grace', 'Joan'];
    for (const name of names)
      await addSubmission(session, id, storedValues({ [question.id]: name }, ids));
    await shortenFirstPage(page, id);
    await login(page);
    await page.goto(`/results/${id}`);
    const cards = page.locator('.submission-card');
    await expect(cards).toHaveCount(1);
    await expect(page.getByText('3 submission(s)')).toBeVisible();
    await expect(page.getByText('1 of 3 shown')).toBeVisible();

    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'CSV' }).click();
    const csv = readFileSync(await (await downloading).path(), 'utf8');
    for (const name of names) expect(csv).toContain(name);
    await expect(cards).toHaveCount(1);

    // The next page continues in place after the last loaded submission is deleted.
    await cards.first().getByRole('button', { name: 'Delete submission' }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Delete submission?' });
    await dialog.getByRole('button', { name: 'Delete submission' }).click();
    await expect(cards).toHaveCount(0);

    const more = page.getByRole('button', { name: 'Load more' });
    await more.click();
    await expect(cards).toHaveCount(2);
    await expect(more).toBeHidden();
  } finally {
    await deleteForm(session, id);
  }
});

test('exports and shows submissions that arrived after the page was loaded', async ({ page }) => {
  const question = seedField('text', elementId(), 'Name');
  const { id, ids } = await importForm(
    session,
    makeForm(uniqueName('late'), [{ title: 'Page', children: [question.id] }], [question]),
  );
  const submit = (name: string) =>
    addSubmission(session, id, storedValues({ [question.id]: name }, ids));
  try {
    await submit('Ada');
    await login(page);
    await page.goto(`/results/${id}`);
    const cards = page.locator('.submission-card');
    await expect(cards).toHaveCount(1);
    await submit('Grace');

    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'CSV' }).click();
    const csv = readFileSync(await (await downloading).path(), 'utf8');
    for (const name of ['Ada', 'Grace']) expect(csv).toContain(name);

    // Deleting the only listed submission brings up the one that is left.
    await cards.first().getByRole('button', { name: 'Delete submission' }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Delete submission?' });
    await dialog.getByRole('button', { name: 'Delete submission' }).click();
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText('Grace');
  } finally {
    await deleteForm(session, id);
  }
});

test('clears all submissions only after typing the confirm word', async ({ page }) => {
  await login(page);
  await page.goto(`/results/${formId}`);
  const cards = page.locator('.submission-card');
  await expect(cards).toHaveCount(2);

  await page.getByRole('button', { name: 'Clear' }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Delete all submissions?' });
  await expect(dialog).toContainText('2 submissions of this form');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await countSubmissions(session, formId)).toBe(2);

  await page.getByRole('button', { name: 'Clear' }).click();
  const confirm = dialog.getByRole('button', { name: 'Delete all' });
  const word = dialog.getByLabel('Type "DELETE" to confirm');
  await word.fill('DELET');
  await expect(confirm).toBeDisabled();
  await word.fill('delete');
  await confirm.click();

  await expect(page.getByText('No submissions yet for this form.')).toBeVisible();
  expect(await countSubmissions(session, formId)).toBe(0);
});
