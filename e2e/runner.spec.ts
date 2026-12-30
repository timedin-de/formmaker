import { expect, test } from './fixtures';
import {
  countSubmissions,
  createForm,
  deleteForm,
  elementId,
  getSubmissions,
  importForm,
  login,
  loginApi,
  makeForm,
  seedField,
  seedGroup,
  showWhen,
  storedValues,
  uniqueName,
  uuid,
  type SeedElement,
  type StoredForm,
} from './helpers';

test('fills a multi-page form from its public share link and stores the submission', async ({
  page,
  request,
}) => {
  const formName = uniqueName('runner');
  const nameId = elementId();
  const ageId = elementId();
  const session = await loginApi(request);
  const { id: formId, ids } = await importForm(
    session,
    makeForm(
      formName,
      [
        { title: 'About you', children: [nameId] },
        { title: 'Details', children: [ageId] },
      ],
      [seedField('text', nameId, 'Name'), seedField('number', ageId, 'Age')],
    ),
  );

  // The runner is public: no login/session needed.
  await page.goto(`/runner/${formId}`);
  await expect(page.getByRole('heading', { name: 'About you' })).toBeVisible();
  await expect(page.getByText('1 of 2')).toBeVisible();

  await page.getByLabel('Name').fill('Grace Hopper');
  await page.getByRole('button', { name: 'Next' }).click();

  await expect(page.getByRole('heading', { name: 'Details' })).toBeVisible();
  await expect(page.getByText('2 of 2')).toBeVisible();
  await page.getByLabel('Age').fill('42');
  await page.getByRole('button', { name: 'Submit' }).click();

  await expect(page.getByRole('heading', { name: 'Thank you!' })).toBeVisible();

  // The submission landed on the server.
  const subs = await getSubmissions(session, formId);
  expect(subs).toHaveLength(1);
  expect(subs[0].values).toMatchObject(
    storedValues({ [nameId]: 'Grace Hopper', [ageId]: 42 }, ids),
  );

  await deleteForm(session, formId);
});

test('long texts neither overflow a narrow screen nor hide the number input', async ({
  page,
  request,
}) => {
  const word = 'x'.repeat(200);
  const [priceId, pickId, tagsId, scaleId] = [elementId(), elementId(), elementId(), elementId()];
  const options = [{ id: 'a', label: word }];
  const session = await loginApi(request);
  const { id: formId, ids } = await importForm(
    session,
    makeForm(
      uniqueName('long-texts'),
      [{ title: word, subtitle: word, children: [priceId, pickId, tagsId, scaleId] }],
      [
        { ...seedField('number', priceId, 'Price'), description: word },
        { ...seedField('choice', pickId, word), options },
        { ...seedField('multiChoice', tagsId, 'Tags'), options },
        {
          ...seedField('scale', scaleId, 'Rating'),
          min: 1,
          max: 5,
          step: 1,
          minLabel: 'x'.repeat(100),
          maxLabel: 'x'.repeat(100),
        },
      ],
    ),
  );
  try {
    // Import rejects such a unit, but forms stored before the limit may have one.
    await page.route(`**/api/forms/${formId}*`, async (route) => {
      const response = await route.fetch();
      const form = (await response.json()) as StoredForm;
      form.elements[ids[priceId]].unit = 'unit '.repeat(200);
      await route.fulfill({ response, json: form });
    });
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(`/runner/${formId}`);

    const input = page.getByLabel('Price');
    await expect(input).toBeVisible();
    await expect(page.getByText('unit unit')).toBeVisible();
    expect((await input.boundingBox())?.width).toBeGreaterThan(80);
    const overflow = await page
      .locator('.scroll')
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBe(0);
  } finally {
    await deleteForm(session, formId);
  }
});

test('a draft is only previewed, never run, even by its owner', async ({ page, request }) => {
  const formName = uniqueName('draft');
  const nameId = elementId();
  const session = await loginApi(request);
  const formId = await createForm(
    session,
    makeForm(
      formName,
      [{ title: 'About you', children: [nameId] }],
      [seedField('text', nameId, 'Name')],
    ),
    { publish: false },
  );
  try {
    await login(page);

    // The landing card says it's a draft; its menu offers the preview instead of filling it in.
    const card = page.locator('.card', { hasText: formName });
    await expect(card.locator('.status')).toHaveText('Draft');
    await card.getByRole('button', { name: 'More actions' }).click();
    await expect(page.getByRole('menuitem', { name: 'Open form' })).toHaveCount(0);
    await page.getByRole('menuitem', { name: 'Preview' }).click();

    // The preview says up front, and again after submitting, that nothing is sent.
    await page.waitForURL(`/builder/preview/${formId}`);
    await expect(page.getByRole('note')).toHaveText(/will not be saved or sent/);
    await page.getByLabel('Name').fill('Preview only');
    await page.getByRole('button', { name: 'Submit' }).click();
    await expect(page.getByText('This was only a preview. Nothing was sent.')).toBeVisible();

    // The share link doesn't run the draft for its owner either, but points to the preview.
    await page.goto(`/runner/${formId}`);
    await expect(
      page.getByRole('heading', { name: 'This form is not published yet' }),
    ).toBeVisible();
    await expect(page.getByLabel('Name')).toHaveCount(0);
    await page.getByRole('link', { name: 'Open preview' }).click();
    await page.waitForURL(`/builder/preview/${formId}`);

    expect(await countSubmissions(session, formId)).toBe(0);
  } finally {
    await deleteForm(session, formId);
  }
});

test('submits when a required field is hidden by a condition', async ({ page, request }) => {
  const formName = uniqueName('runner-hidden');
  const nameId = elementId();
  const conditionalId = elementId();
  const session = await loginApi(request);
  const { id: formId, ids } = await importForm(
    session,
    makeForm(
      formName,
      [{ title: 'Details', children: [nameId, conditionalId] }],
      [
        { ...seedField('text', nameId, 'Name'), required: true },
        {
          ...seedField('text', conditionalId, 'Extra info'),
          required: true,
          enabledWhen: showWhen(nameId, 'show'),
        },
      ],
    ),
  );

  await page.goto(`/runner/${formId}`);
  await page.getByLabel('Name').fill('Ada Lovelace');

  // The required conditional field stays hidden, so the empty form submits fine.
  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByRole('heading', { name: 'Thank you!' })).toBeVisible();
  await expect(page.getByLabel('Extra info')).toHaveCount(0);

  const subs = await getSubmissions(session, formId);
  expect(subs).toHaveLength(1);
  expect(subs[0].values).toMatchObject({ [ids[nameId]]: 'Ada Lovelace' });
  expect(subs[0].values).not.toHaveProperty(ids[conditionalId]);

  await deleteForm(session, formId);
});

test('blocks submission while a revealed required field is still empty', async ({
  page,
  request,
}) => {
  const formName = uniqueName('runner-revealed');
  const triggerId = elementId();
  const conditionalId = elementId();
  const session = await loginApi(request);
  const formId = await createForm(
    session,
    makeForm(
      formName,
      [{ title: 'Details', children: [triggerId, conditionalId] }],
      [
        seedField('text', triggerId, 'Trigger'),
        {
          ...seedField('text', conditionalId, 'Extra info'),
          required: true,
          enabledWhen: showWhen(triggerId, 'yes'),
        },
      ],
    ),
  );

  await page.goto(`/runner/${formId}`);
  await page.getByLabel('Trigger').fill('yes');
  await expect(page.getByLabel('Extra info')).toBeVisible();

  // Empty required field is now visible → submission is blocked.
  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByText('This field is required')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Thank you!' })).toHaveCount(0);

  await page.getByLabel('Extra info').fill('Ada Lovelace');
  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByRole('heading', { name: 'Thank you!' })).toBeVisible();

  await deleteForm(session, formId);
});

test('clears a picked single-choice answer', async ({ page, request }) => {
  const choiceId = elementId();
  const session = await loginApi(request);
  const formId = await createForm(
    session,
    makeForm(
      uniqueName('runner-clear'),
      [{ title: 'Pick', children: [choiceId] }],
      [
        {
          ...seedField('choice', choiceId, 'Colour'),
          options: [
            { id: uuid(), label: 'Red' },
            { id: uuid(), label: 'Blue' },
          ],
        },
      ],
    ),
  );

  await page.goto(`/runner/${formId}`);
  const clear = page.getByRole('button', { name: 'Clear' });
  await expect(clear).toHaveCount(0);
  await page.getByRole('radio', { name: 'Red' }).check();
  await clear.click();
  await expect(page.getByRole('radio', { name: 'Red' })).not.toBeChecked();
  await expect(clear).toHaveCount(0);

  await deleteForm(session, formId);
});

test('starts over after confirming, clearing the answers and the draft', async ({
  page,
  request,
}) => {
  const nameId = elementId();
  const ageId = elementId();
  const session = await loginApi(request);
  const formId = await createForm(
    session,
    makeForm(
      uniqueName('runner-reset'),
      [
        { title: 'About you', children: [nameId] },
        { title: 'Details', children: [ageId] },
      ],
      [seedField('text', nameId, 'Name'), seedField('number', ageId, 'Age')],
    ),
  );

  await page.goto(`/runner/${formId}`);
  await page.getByLabel('Name').fill('Grace Hopper');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByLabel('Age').fill('42');

  const startOver = page.getByRole('button', { name: 'Start over' });
  const dialog = page.getByRole('alertdialog', { name: 'Start over?' });

  // Cancelling keeps everything.
  await startOver.click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel('Age')).toHaveValue('42');

  await startOver.click();
  await dialog.getByRole('button', { name: 'Start over' }).click();
  await expect(page.getByRole('heading', { name: 'About you' })).toBeVisible();
  await expect(page.getByLabel('Name')).toHaveValue('');

  // The draft is gone too, so a reload starts empty.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'About you' })).toBeVisible();
  await expect(page.getByLabel('Name')).toHaveValue('');

  await deleteForm(session, formId);
});

test('a start-over dialog does not outlive its form', async ({ page, request }) => {
  const nameId = elementId();
  const cityId = elementId();
  const session = await loginApi(request);
  const formA = await createForm(
    session,
    makeForm(
      uniqueName('runner-reset-a'),
      [{ title: 'A', children: [nameId] }],
      [seedField('text', nameId, 'Name')],
    ),
  );
  const formB = await createForm(
    session,
    makeForm(
      uniqueName('runner-reset-b'),
      [{ title: 'B', children: [cityId] }],
      [seedField('text', cityId, 'City')],
    ),
  );

  // Form B has saved answers.
  await page.goto(`/runner/${formB}`);
  await page.getByLabel('City').fill('Paris');
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), `formmaker.draft.${formB}`))
    .toContain('Paris');

  // On form A, with B earlier in the history, the dialog is open when history jumps to B.
  await page.goto(`/runner/${formA}`);
  await page.evaluate(
    ([a, b]) => {
      history.pushState(null, '', `/runner/${b}`);
      history.pushState(null, '', `/runner/${a}`);
    },
    [formA, formB],
  );
  await page.getByRole('button', { name: 'Start over' }).click();
  await expect(page.getByRole('alertdialog', { name: 'Start over?' })).toBeVisible();
  await page.evaluate(() => history.back());

  await expect(page.getByRole('heading', { name: 'B' })).toBeVisible();
  await expect(page.getByRole('alertdialog', { name: 'Start over?' })).toHaveCount(0);
  await expect(page.getByLabel('City')).toHaveValue('Paris');

  await deleteForm(session, formA);
  await deleteForm(session, formB);
});

test('starting over empties a signature pad that stays on screen', async ({ page, request }) => {
  const sigId = elementId();
  const session = await loginApi(request);
  const formId = await createForm(
    session,
    makeForm(
      uniqueName('runner-reset-sig'),
      [{ title: 'Sign', children: [sigId] }],
      [seedField('signature', sigId, 'Signature')],
    ),
  );

  await page.goto(`/runner/${formId}`);
  const canvas = page.locator('fm-signature-pad canvas');
  const hint = page.getByText('Sign above');
  await expect(hint).toBeVisible();

  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 60, { steps: 5 });
  await page.mouse.up();
  await expect(hint).toHaveCount(0);

  await page.getByRole('button', { name: 'Start over' }).click();
  await page
    .getByRole('alertdialog', { name: 'Start over?' })
    .getByRole('button', { name: 'Start over' })
    .click();
  await expect(hint).toBeVisible();

  await deleteForm(session, formId);
});

test('shows a question when a multi-choice answer is exactly the listed options', async ({
  page,
  request,
}) => {
  const multiId = elementId();
  const dependentId = elementId();
  const [a, b, c] = [uuid(), uuid(), uuid()];
  const session = await loginApi(request);
  const formId = await createForm(
    session,
    makeForm(
      uniqueName('runner-multi-eq'),
      [{ title: 'Pick', children: [multiId, dependentId] }],
      [
        {
          ...seedField('multiChoice', multiId, 'Toppings'),
          options: [
            { id: a, label: 'Cheese' },
            { id: b, label: 'Ham' },
            { id: c, label: 'Olives' },
          ],
        },
        {
          ...seedField('text', dependentId, 'Classic'),
          enabledWhen: {
            logic: 'all',
            conditions: [
              { fieldId: multiId, operator: 'eq', operand: { kind: 'literal', value: [b, a] } },
            ],
            groups: [],
          },
        },
      ],
    ),
  );

  await page.goto(`/runner/${formId}`);
  const dependent = page.getByLabel('Classic');
  await page.getByRole('checkbox', { name: 'Cheese' }).check();
  await expect(dependent).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Ham' }).check();
  await expect(dependent).toBeVisible();
  await page.getByRole('checkbox', { name: 'Olives' }).check();
  await expect(dependent).toHaveCount(0);

  await deleteForm(session, formId);
});

/** An optional question of `type`, with the props its schema requires. */
function seedOptionalQuestion(type: string, id: string): SeedElement {
  const field = seedField(type, id, `Optional ${type}`);
  if (type === 'choice' || type === 'dropdown' || type === 'multiChoice') {
    return {
      ...field,
      options: [
        { id: uuid(), label: 'Yes' },
        { id: uuid(), label: 'No' },
      ],
    };
  }
  if (type === 'scale') return { ...field, min: 1, max: 5, step: 1, minLabel: '', maxLabel: '' };
  return field;
}

test('submits a form mixing display-only elements with every question type', async ({
  page,
  request,
}) => {
  const formName = uniqueName('runner-mixed');
  const nameId = elementId();
  const displayIds = [elementId(), elementId(), elementId(), elementId(), elementId()];
  const optionalIds = new Map(
    [
      'longText',
      'number',
      'date',
      'time',
      'dateTime',
      'boolean',
      'choice',
      'dropdown',
      'multiChoice',
      'scale',
      'file',
      'signature',
    ].map((type) => [type, elementId()]),
  );
  const groupId = elementId();
  const session = await loginApi(request);
  const { id: formId, ids } = await importForm(
    session,
    makeForm(
      formName,
      [
        { title: 'Details', children: [displayIds[0], displayIds[1], nameId, groupId] },
        { title: 'Closing', children: [displayIds[3], displayIds[4]] },
      ],
      [
        seedField('textdisplay', displayIds[0], 'Please answer honestly.'),
        seedField('section', displayIds[1], 'Personal'),
        { ...seedField('text', nameId, 'Name'), required: true },
        seedGroup(groupId, 'More', [displayIds[2], ...optionalIds.values()]),
        seedField('textdisplay', displayIds[2], 'Everything below is optional.'),
        ...[...optionalIds].map(([type, id]) => seedOptionalQuestion(type, id)),
        seedField('section', displayIds[3], 'Almost done'),
        seedField('textdisplay', displayIds[4], 'Thanks for your time.'),
      ],
    ),
  );

  await page.goto(`/runner/${formId}`);
  await expect(page.getByText('Please answer honestly.')).toBeVisible();
  await page.getByLabel('Name').fill('Ada Lovelace');
  await page.getByRole('button', { name: 'Next' }).click();

  await expect(page.getByRole('heading', { name: 'Closing' })).toBeVisible();
  await expect(page.getByText('Thanks for your time.')).toBeVisible();
  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByRole('heading', { name: 'Thank you!' })).toBeVisible();

  // Only questions are stored; display-only elements never carry a value.
  const subs = await getSubmissions(session, formId);
  expect(subs).toHaveLength(1);
  expect(subs[0].values).toMatchObject({ [ids[nameId]]: 'Ada Lovelace' });
  for (const id of displayIds) expect(subs[0].values).not.toHaveProperty(ids[id]);
  for (const id of Object.keys(subs[0].values)) {
    expect([nameId, ...optionalIds.values()].map((seeded) => ids[seeded])).toContain(id);
  }

  await deleteForm(session, formId);
});

test('enforces required fields nested inside groups', async ({ page, request }) => {
  const formName = uniqueName('runner-group');
  const groupId = elementId();
  const memberId = elementId();
  const session = await loginApi(request);
  const formId = await createForm(
    session,
    makeForm(
      formName,
      [{ title: 'Details', children: [groupId] }],
      [
        {
          id: groupId,
          type: 'group',
          label: 'Team',
          description: '',
          width: 1,
          children: [memberId],
        },
        { ...seedField('text', memberId, 'Member'), required: true },
      ],
    ),
  );

  await page.goto(`/runner/${formId}`);
  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByText('This field is required')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Thank you!' })).toHaveCount(0);

  await page.getByLabel('Member').fill('Ada Lovelace');
  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByRole('heading', { name: 'Thank you!' })).toBeVisible();

  await deleteForm(session, formId);
});

test('picks a scale value from its radio group', async ({ page, request }) => {
  const scaleId = elementId();
  const session = await loginApi(request);
  const { id: formId, ids } = await importForm(
    session,
    makeForm(
      uniqueName('runner-scale'),
      [{ title: 'Rating', children: [scaleId] }],
      [
        {
          ...seedField('scale', scaleId, 'How likely are you to recommend us?'),
          min: 0,
          max: 10,
          step: 1,
          minLabel: 'Not at all',
          maxLabel: 'Very likely',
        },
      ],
    ),
  );

  await page.goto(`/runner/${formId}`);
  const scale = page.getByRole('radiogroup', { name: 'How likely are you to recommend us?' });
  await expect(scale.getByRole('radio')).toHaveCount(11);

  await scale.getByRole('radio', { name: '7' }).check();
  await page.keyboard.press('ArrowRight');
  await expect(scale.getByRole('radio', { name: '8' })).toBeChecked();

  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByRole('heading', { name: 'Thank you!' })).toBeVisible();
  const subs = await getSubmissions(session, formId);
  expect(subs[0].values).toMatchObject({ [ids[scaleId]]: 8 });

  await deleteForm(session, formId);
});

test('stores readonly answers as the server computes them, never as sent', async ({
  page,
  request,
}) => {
  const peopleId = elementId();
  const priceId = elementId();
  const session = await loginApi(request);
  const { id: formId, ids } = await importForm(
    session,
    makeForm(
      uniqueName('runner-readonly'),
      [{ title: 'Booking', children: [peopleId, priceId] }],
      [
        seedField('number', peopleId, 'People'),
        {
          ...seedField('number', priceId, 'Price'),
          readonly: true,
          defaultValue: { kind: 'expression', expression: `30 * ${peopleId}` },
        },
      ],
    ),
  );
  const people = ids[peopleId];
  const price = ids[priceId];

  // A tampered draft can't pin the price: it is recalculated on load.
  await page.goto(`/runner/${formId}`);
  await page.evaluate(
    ([key, values]) => localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), values })),
    [`formmaker.draft.${formId}`, { [people]: 2, [price]: 10 }] as const,
  );
  await page.reload();
  await expect(page.getByLabel('People')).toHaveValue('2');
  await expect(page.getByLabel('Price')).toHaveValue('60');
  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByRole('heading', { name: 'Thank you!' })).toBeVisible();

  // A request that sends the price itself is rejected, even with the right value.
  for (const sent of [10, 60]) {
    const res = await request.post(`/api/forms/${formId}/submissions`, {
      data: { formId, durationMs: 1000, values: { [people]: 3, [price]: sent } },
    });
    expect(res.status()).toBe(400);
  }

  const subs = await getSubmissions(session, formId);
  expect(subs.map((s) => s.values)).toEqual([{ [people]: 2, [price]: 60 }]);

  await deleteForm(session, formId);
});
