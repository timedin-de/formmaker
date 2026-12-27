import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './fixtures';
import {
  addSubmission,
  clickDelete,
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
  uuid,
  type ApiSession,
} from './helpers';

const WCAG_TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag2aaa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
  'best-practice',
  'EN-301-549',
  'section508',
  'ACT',
  'TTv5',
  'experimental',
];

/**
 * Waits for running animations, except endless ones such as spinners. Text that is still
 * fading in, like the error of a form field, has too little contrast for axe.
 */
async function animationsFinished(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const running = document
      .getAnimations()
      .filter(
        (a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity,
      );
    // `finished` rejects when an animation is cancelled, e.g. because its element is removed.
    await Promise.allSettled(running.map((a) => a.finished));
  });
}

async function expectNoViolations(page: Page): Promise<void> {
  await animationsFinished(page);
  const { violations } = await new AxeBuilder({ page })
    .withTags(WCAG_TAGS)
    .exclude('[id^="mat-snack-bar-container-live"]')
    .exclude('mat-snack-bar-container')
    .exclude('.mat-mdc-menu-item')
    .analyze();
  expect(
    violations.map((v) => ({
      rule: v.id,
      impact: v.impact,
      targets: v.nodes.map((n) => n.target.join(' ')),
    })),
  ).toEqual([]);
}

/** Mock form covering many element types: the shared example from the repo root. */
function mockForm(name: string): Record<string, unknown> {
  const now = new Date().toISOString();
  const example = JSON.parse(readFileSync('example.json', 'utf8')) as Record<string, unknown>;
  return { ...example, id: uuid(), name, createdAt: now, updatedAt: now };
}

/** 1×1 transparent PNG, enough for signature and file values. */
const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

/** Values for every visible question of example.json, covering each value kind. */
function exampleValues(name: string): Record<string, unknown> {
  return {
    q_name: name,
    q_email: 'jane@example.com',
    q_phone: '+1 555 0100',
    q_website: 'https://example.com',
    q_dob: '1990-05-01',
    q_time: '09:15',
    q_terms: true,
    q_favorite: 'choc',
    q_country: 'US',
    q_tags: ['a', 'b'],
    q_price: 49.99,
    q_quantity: '12',
    q_bio: 'Writes **markdown** and code.',
    q_rating: 4,
    q_upload: [{ name: 'doc.png', size: 68, mimeType: 'image/png', dataUrl: PNG_DATA_URL }],
    q_street: 'Main Street 1',
    q_city: 'Springfield',
    q_sign: { dataUrl: PNG_DATA_URL, width: 1, height: 1, mimeType: 'image/png' },
  };
}

/** Selects a canvas row by its exact label. */
async function selectRow(page: Page, label: string): Promise<void> {
  await page
    .locator('.row-select', { has: page.locator('.name', { hasText: new RegExp(`^${label}$`) }) })
    .click();
}

/**
 * Opens the example form for filling in and waits for its signature pad. The pad is deferred, and
 * its button is in the DOM shortly before its text is, which axe reports as a nameless button.
 */
async function openExampleForm(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await expect(
    page.locator('fm-signature-pad').getByRole('button', { name: 'Clear' }),
  ).toBeVisible();
}

test.describe('accessibility', () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'A11y not browser dependent. Only checked for chromium',
  );
  let session: ApiSession;
  let formId: string;
  /** Stored element ids by the ids in example.json. */
  let ids: Record<string, string>;

  test.beforeEach(async ({ request }) => {
    session = await loginApi(request);
    ({ id: formId, ids } = await importForm(session, mockForm(uniqueName('a11y'))));
  });

  test.afterEach(async () => {
    await deleteForm(session, formId);
  });

  test.describe('login', () => {
    test('login page', async ({ page }) => {
      await page.goto('/login');
      await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
      await expectNoViolations(page);
    });

    test('login page with a failed sign-in', async ({ page }) => {
      await page.goto('/login');
      await page.getByLabel('Email address', { exact: true }).fill('admin@formmaker.local');
      await page.getByLabel('Password', { exact: true }).fill('definitely-wrong');
      await page.getByRole('button', { name: 'Sign in' }).click();
      await expect(page.getByText('Login failed. Check your credentials.')).toBeVisible();
      await expectNoViolations(page);
    });
  });

  test.describe('landing', () => {
    test('landing page', async ({ page }) => {
      await login(page);
      await expect(page.locator('.card').first()).toBeVisible();
      await expectNoViolations(page);
    });

    test('import menu', async ({ page }) => {
      await login(page);
      await page.getByRole('button', { name: 'More import options' }).click();
      await expect(page.getByRole('menuitem', { name: 'Import from text' })).toBeVisible();
      await expectNoViolations(page);
    });

    test('import-from-text dialog', async ({ page }) => {
      await login(page);
      await page.getByRole('button', { name: 'More import options' }).click();
      await page.getByRole('menuitem', { name: 'Import from text' }).click();
      await expect(page.getByText('Import form from text')).toBeVisible();
      await expectNoViolations(page);
    });

    test('delete-form confirmation', async ({ page }) => {
      await login(page);
      await clickDelete(page.locator('.card').first());
      await expect(page.getByRole('alertdialog', { name: 'Delete form?' })).toBeVisible();
      await expectNoViolations(page);
    });
  });

  test.describe('account', () => {
    test('account page', async ({ page }) => {
      await login(page);
      await page.goto('/account');
      await expect(page.getByRole('heading', { name: 'My account' })).toBeVisible();
      await expectNoViolations(page);
    });

    test('account deletion confirmation', async ({ page }) => {
      await login(page);
      await page.goto('/account');
      await page.getByRole('button', { name: 'Delete account' }).click();
      await expect(page.getByRole('button', { name: 'Delete permanently' })).toBeVisible();
      await expectNoViolations(page);
    });
  });

  test.describe('runner', () => {
    test('first page of the example form', async ({ page }) => {
      await openExampleForm(page, `/runner/${formId}`);
      await expect(page.locator('input, textarea').first()).toBeVisible();
      await expectNoViolations(page);
    });

    test('example form with every conditional field revealed', async ({ page }) => {
      await openExampleForm(page, `/runner/${formId}`);
      await page.getByLabel('Quantity (text, numeric input)').fill('12');
      await expect(page.getByLabel('Bio')).toBeVisible();
      await expectNoViolations(page);
    });

    test('start-over confirmation', async ({ page }) => {
      await openExampleForm(page, `/runner/${formId}`);
      await page.getByRole('button', { name: 'Start over' }).click();
      await expect(page.getByRole('alertdialog', { name: 'Start over?' })).toBeVisible();
      await expectNoViolations(page);
    });

    test('validation errors', async ({ page }) => {
      await openExampleForm(page, `/runner/${formId}`);
      await page.getByLabel('Full name').fill('');
      await page.getByRole('button', { name: 'Submit' }).click();
      await expect(page.getByText('This field is required').first()).toBeVisible();
      await expectNoViolations(page);
    });

    test('scale of eleven values, in a row and stacked', async ({ page }) => {
      const scale = {
        ...seedField('scale', elementId(), 'How likely are you to recommend us?'),
        min: 0,
        max: 10,
        step: 1,
        minLabel: 'Not at all',
        maxLabel: 'Very likely',
      };
      const scaleId = await createForm(
        session,
        makeForm(uniqueName('a11y-scale'), [{ title: 'Rating', children: [scale.id] }], [scale]),
      );
      try {
        await page.goto(`/runner/${scaleId}`);
        const group = page.getByRole('radiogroup', { name: scale.label });
        await group.getByRole('radio', { name: '7' }).check();
        await expect(group.getByRole('radio', { name: '7' })).toBeChecked();
        // A picked answer can be cleared again.
        await expect(page.getByRole('button', { name: 'Clear' })).toBeVisible();
        // Axe only flags several labels on one input as "incomplete", and screen readers disagree
        // on which one they read.
        const labelCounts = await group
          .getByRole('radio')
          .evaluateAll((inputs) => inputs.map((i) => (i as HTMLInputElement).labels?.length));
        expect(labelCounts).toEqual(Array<number>(11).fill(1));
        await expectNoViolations(page);

        // Too narrow for eleven values in a row: they stack, with the end labels beside them.
        await page.setViewportSize({ width: 400, height: 900 });
        await expect(group.getByText('Very likely')).toBeVisible();
        await expectNoViolations(page);
      } finally {
        await deleteForm(session, scaleId);
      }
    });

    test('later page and thank-you screen', async ({ page }) => {
      const name = seedField('text', elementId(), 'Name');
      const age = seedField('number', elementId(), 'Age');
      const multiPageId = await createForm(
        session,
        makeForm(
          uniqueName('a11y-pages'),
          [
            { title: 'About you', subtitle: 'Step **one**', children: [name.id] },
            { title: 'Details', children: [age.id] },
          ],
          [name, age],
        ),
      );
      try {
        await page.goto(`/runner/${multiPageId}`);
        await page.getByLabel('Name').fill('Grace Hopper');
        await page.getByRole('button', { name: 'Next' }).click();
        await expect(page.getByRole('heading', { name: 'Details' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Back' }).nth(1)).toBeVisible();
        await expectNoViolations(page);

        await page.getByLabel('Age').fill('42');
        await page.getByRole('button', { name: 'Submit' }).click();
        await expect(page.getByRole('heading', { name: 'Thank you!' })).toBeVisible();
        await expectNoViolations(page);
      } finally {
        await deleteForm(session, multiPageId);
      }
    });

    test('builder preview with its note', async ({ page }) => {
      await login(page);
      await openExampleForm(page, `/builder/preview/${formId}`);
      await expect(page.getByRole('note')).toBeVisible();
      await expectNoViolations(page);
    });

    test('draft: landing card and the not-published notice', async ({ page }) => {
      const name = uniqueName('a11y-draft');
      const draftId = await createForm(
        session,
        makeForm(name, [{ title: 'Draft', children: [] }]),
        {
          publish: false,
        },
      );
      try {
        await login(page);
        await expect(page.locator('.card', { hasText: name }).locator('.status')).toBeVisible();
        await expectNoViolations(page);

        await page.goto(`/runner/${draftId}`);
        await expect(
          page.getByRole('heading', { name: 'This form is not published yet' }),
        ).toBeVisible();
        await expectNoViolations(page);
      } finally {
        await deleteForm(session, draftId);
      }
    });
  });

  test.describe('builder', () => {
    test('existing form', async ({ page }) => {
      await login(page);
      await page.goto(`/builder?id=${formId}`);
      await expect(page.locator('mat-form-field').first()).toBeVisible();
      await expectNoViolations(page);
    });

    test('new empty form', async ({ page }) => {
      await login(page);
      await page.getByRole('button', { name: 'New form' }).first().click();
      await page.waitForURL(/\/builder\?id=/);
      const newId = new URL(page.url()).searchParams.get('id') as string;
      try {
        await expect(page.locator('mat-form-field').first()).toBeVisible();
        await expectNoViolations(page);
      } finally {
        await deleteForm(session, newId);
      }
    });

    test('property panel with validations and a condition', async ({ page }) => {
      await login(page);
      await page.goto(`/builder?id=${formId}`);
      await selectRow(page, 'Phone');
      await expect(page.locator('fm-property-panel input').first()).toBeVisible();
      await expectNoViolations(page);
    });

    test('property panel for a choice question', async ({ page }) => {
      await login(page);
      await page.goto(`/builder?id=${formId}`);
      await selectRow(page, 'Country');
      await expect(page.locator('fm-property-panel input').first()).toBeVisible();
      await expectNoViolations(page);
    });

    test('property panel with a static choice default', async ({ page }) => {
      await login(page);
      await page.goto(`/builder?id=${formId}`);
      await selectRow(page, 'Favorite color');
      await expect(page.locator('fm-property-panel fm-option-picker').first()).toBeVisible();
      await expectNoViolations(page);
    });

    test('property panel with a mismatched static default', async ({ page }) => {
      const age = {
        ...seedField('number', elementId(), 'Age'),
        defaultValue: { kind: 'static', value: 'twelve' },
      };
      const typedId = await createForm(
        session,
        makeForm(uniqueName('a11y-typed'), [{ title: 'Details', children: [age.id] }], [age]),
      );
      try {
        await login(page);
        await page.goto(`/builder?id=${typedId}`);
        await selectRow(page, 'Age');
        await expect(page.getByText("Doesn't match the question type")).toBeVisible();
        await expectNoViolations(page);
      } finally {
        await deleteForm(session, typedId);
      }
    });

    test('property modal on a narrow screen', async ({ page }) => {
      await page.setViewportSize({ width: 800, height: 900 });
      await login(page);
      await page.goto(`/builder?id=${formId}`);
      await selectRow(page, 'Full name');
      await expect(page.locator('dialog fm-property-panel')).toBeVisible();
      await expectNoViolations(page);
    });

    test('texts that are too long', async ({ page }) => {
      await login(page);
      await page.goto(`/builder?id=${formId}`);
      await selectRow(page, 'Phone');
      let patches = 0;
      page.on('request', (request) => {
        if (request.method() === 'PATCH') patches++;
      });
      await page.getByLabel('Form name').fill('x'.repeat(201));
      await page.getByLabel('Page title').fill('x'.repeat(201));
      await page.getByLabel('Subtitle').fill('x'.repeat(10_001));
      await page.locator('fm-property-panel').getByLabel('Description').fill('x'.repeat(10_001));
      await expect(page.getByText('At most 200 characters. Not saved.')).toHaveCount(2);
      await expect(page.getByText('At most 10,000 characters. Not saved.')).toHaveCount(2);
      await expectNoViolations(page);
      expect(patches).toBe(0);
    });

    test('changes that could not be saved', async ({ page }) => {
      await login(page);
      await page.goto(`/builder?id=${formId}`);
      await page.route(`**/api/forms/${formId}`, (route) =>
        route.request().method() === 'PATCH'
          ? route.fulfill({ status: 400, json: { error: 'rejected' } })
          : route.fallback(),
      );
      await page.getByLabel('Form name').fill('Renamed');
      await page.getByRole('button', { name: 'Preview' }).click();
      await expect(page.getByRole('button', { name: 'Download backup' })).toBeVisible();
      await expectNoViolations(page);

      await page.getByRole('link', { name: 'Forms' }).click();
      await expect(page.getByRole('dialog', { name: 'Leave the form?' })).toBeVisible();
      await expectNoViolations(page);
    });

    test('add-question dialog', async ({ page }) => {
      await login(page);
      await page.goto(`/builder?id=${formId}`);
      await page.getByRole('button', { name: 'Add question' }).first().click();
      await expect(page.locator('dialog fm-builder-palette')).toBeVisible();
      await expectNoViolations(page);
    });
  });

  test.describe('results', () => {
    test('without submissions', async ({ page }) => {
      await login(page);
      await page.goto(`/results/${formId}`);
      await expect(page.getByText('0 submissions')).toBeVisible();
      await expectNoViolations(page);
    });

    test('with real submissions', async ({ page }) => {
      await addSubmission(session, formId, storedValues(exampleValues('Jane Doe'), ids));
      // A minimal one: only required fields, so empty cells render too.
      const minimal = exampleValues('John Roe');
      for (const key of ['q_phone', 'q_website', 'q_time', 'q_street', 'q_city', 'q_rating']) {
        delete minimal[key];
      }
      await addSubmission(session, formId, storedValues(minimal, ids));

      await login(page);
      await page.goto(`/results/${formId}`);
      await expect(page.locator('.submission-card')).toHaveCount(2);
      await expectNoViolations(page);
    });

    test('with more submissions to load', async ({ page }) => {
      for (const name of ['Jane Doe', 'John Roe'])
        await addSubmission(session, formId, storedValues(exampleValues(name), ids));
      await shortenFirstPage(page, formId);
      await login(page);
      await page.goto(`/results/${formId}`);
      const more = page.getByRole('button', { name: 'Load more' });
      await expect(more).toBeEnabled();
      await expectNoViolations(page);

      // While the next page loads.
      await page.route('**/submissions?cursor=*', () => undefined);
      await more.click();
      await expect(more).toBeDisabled();
      await expectNoViolations(page);
    });

    test('delete-submission and clear-all confirmations', async ({ page }) => {
      await addSubmission(session, formId, storedValues(exampleValues('Jane Doe'), ids));
      await login(page);
      await page.goto(`/results/${formId}`);

      await page.getByRole('button', { name: 'Delete submission' }).click();
      await expect(page.getByRole('alertdialog', { name: 'Delete submission?' })).toBeVisible();
      await expectNoViolations(page);
      await page.keyboard.press('Escape');

      await page.getByRole('button', { name: 'Clear' }).click();
      const clear = page.getByRole('alertdialog', { name: 'Delete all submissions?' });
      await clear.getByLabel('Type "DELETE" to confirm').fill('DELETE');
      await expect(clear.getByRole('button', { name: 'Delete all' })).toBeEnabled();
      await expectNoViolations(page);
    });
  });
});
