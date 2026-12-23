// SPDX-License-Identifier: AGPL-3.0-only

// Two people in two browsers on one server.
import type { Page } from '@playwright/test';
import {
  allow,
  askToConnect,
  connect,
  expect,
  expectLoaded,
  expectPage,
  expectSaved,
  expectStatus,
  load,
  marked,
  note,
  save,
  setUp,
  signIn,
  status,
  test,
  unlock,
} from './testing.ts';

test.use({ group: true });

/** Chooses `action` for robin. */
async function change(page: Page, action: string, password: string) {
  await page.getByRole('button', { name: 'Change robin' }).click();
  await page.getByRole('radio', { name: action, exact: true }).check();
  await page.getByLabel('Your own password').fill(password);
  await page.getByRole('button', { name: 'Confirm' }).click();
}

/** Waits until the browser has forgotten the access: leaving the page before would keep it. */
async function disconnect(page: Page) {
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await expect(status(page)).toContainText('Disconnected.');
}

async function fillPassword(page: Page, password: string) {
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Password again').fill(password);
}

test('an admin invites someone, who has a space of their own until they are shut out', async ({
  page,
  stack,
  browser,
  problems,
}) => {
  test.slow();
  const [adminPassword, robinPassword] = [marked('synthetic admin'), marked('synthetic robin')];
  const [adminText, robinText] = [marked('The admin’s note'), marked('A note of robin’s')];
  await setUp(page, stack, adminPassword);
  await connect(page, stack);
  await save(page, adminText);
  await expectSaved(page);

  await page.goto(stack.url);
  await page.getByRole('link', { name: 'People' }).click();
  await expectPage(page, 'People');
  await page.getByRole('button', { name: 'Invite someone' }).click();
  await page.getByLabel('Your own password').fill(adminPassword);
  await page.getByRole('button', { name: 'Make a link' }).click();
  const shown = page.locator('code');
  await expect(shown).toContainText(`${stack.url}/join#`);
  const link = (await shown.textContent()) ?? '';
  const secret = link.split('#')[1] ?? '';
  expect(stack.find(secret), 'the secret is on the server').toEqual([]);

  const other = await browser.newContext();
  try {
    const theirs = await other.newPage();
    await theirs.goto(link);
    await expectPage(theirs, 'Create your account');
    // Opening it is not using it.
    await theirs.reload();
    await expectPage(theirs, 'Create your account');
    await theirs.getByLabel('Username').fill('Robin');
    await fillPassword(theirs, robinPassword);
    await theirs.getByRole('button', { name: 'Create account' }).click();
    await expectPage(theirs, 'You are signed in');
    await expect(theirs.getByText('robin', { exact: true })).toBeVisible();
    await expect(theirs.getByRole('link', { name: 'People' })).toHaveCount(0);
    await expect(theirs.getByRole('link', { name: /^Open / })).toHaveAttribute(
      'href',
      `${stack.app}/`,
    );

    // The same app, and nothing of the admin's in it: `connect` expects an empty one.
    await connect(theirs, stack);
    await save(theirs, robinText);
    await expectSaved(theirs);
    expect(stack.find(robinText), 'the note is readable on the server').toEqual([]);

    // Another visit to the link leads nowhere.
    const again = await other.newPage();
    await again.goto(link);
    await expectPage(again, 'This link does not work');
    await again.close();

    await page.reload();
    await change(page, 'Remove', adminPassword);
    await expect(page.getByRole('status')).toHaveText('robin is removed.');
    await theirs.reload();
    await unlock(theirs);
    await expectLoaded(theirs, robinText);
    await save(theirs, 'Too late');
    await expect(theirs.getByText('This account was removed.')).toBeVisible();

    await change(page, 'Take back', adminPassword);
    await expect(page.getByRole('status')).toHaveText('robin is back.');
    await save(theirs, 'Back again');
    await expectSaved(theirs);

    await change(page, 'Suspend', adminPassword);
    await expect(page.getByRole('status')).toHaveText('robin is suspended.');
    await load(theirs);
    await expect(status(theirs)).not.toHaveText('Loaded from your server.');
    await theirs.goto(stack.url);
    await expectPage(theirs, 'Sign in');
  } finally {
    await other.close();
  }

  await page.goto(stack.app);
  await unlock(page);
  await expectLoaded(page, adminText);
  expectStatus(problems, 403);
});

test('someone else in the same browser does not get the first one’s key', async ({
  page,
  stack,
  browser,
}) => {
  test.slow();
  const [adminPassword, robinPassword] = [marked('synthetic admin'), marked('synthetic robin')];
  await setUp(page, stack, adminPassword);
  await page.goto(`${stack.url}/people`);
  await page.getByRole('button', { name: 'Invite someone' }).click();
  await page.getByLabel('Your own password').fill(adminPassword);
  await page.getByRole('button', { name: 'Make a link' }).click();
  const link = (await page.locator('code').textContent()) ?? '';
  const text = marked('The admin’s note');
  await connect(page, stack);
  await save(page, text);
  await expectSaved(page);

  // The admin goes, robin comes.
  await disconnect(page);
  await page.context().clearCookies();
  await page.goto(link);
  await page.getByLabel('Username').fill('robin');
  await fillPassword(page, robinPassword);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expectPage(page, 'You are signed in');
  await askToConnect(page, stack);
  await allow(page, stack);
  await unlock(page);
  await expect(page.getByRole('heading', { name: 'Whose key is this?' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0);

  const other = await browser.newContext();
  try {
    // Nothing was planted in robin's space: in a browser of their own they can begin.
    const theirs = await other.newPage();
    await theirs.goto(stack.url);
    await theirs.getByLabel('Username').fill('robin');
    await theirs.getByLabel('Password').fill(robinPassword);
    await theirs.getByRole('button', { name: 'Sign in' }).click();
    await expectPage(theirs, 'You are signed in');
    await connect(theirs, stack);
  } finally {
    await other.close();
  }

  // The admin comes back, and all is as it was.
  await disconnect(page);
  await page.context().clearCookies();
  await page.goto(stack.app);
  await page.getByLabel('Your server').fill(stack.url);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await signIn(page, adminPassword);
  await expectPage(page, 'Let this app in?');
  await allow(page, stack);
  await unlock(page);
  await expectLoaded(page, text);
});

test('a new sign-in link replaces a forgotten password, and the note is still there', async ({
  page,
  stack,
  browser,
}) => {
  test.slow();
  const adminPassword = marked('synthetic admin');
  const text = marked('Written before');
  await setUp(page, stack, adminPassword);
  await page.goto(`${stack.url}/people`);
  await page.getByRole('button', { name: 'Invite someone' }).click();
  await page.getByLabel('Username, if you like').fill('robin');
  await page.getByLabel('Your own password').fill(adminPassword);
  await page.getByRole('button', { name: 'Make a link' }).click();
  const other = await browser.newContext();
  try {
    const theirs = await other.newPage();
    await theirs.goto((await page.locator('code').textContent()) ?? '');
    await expect(theirs.getByLabel('Username')).toHaveValue('robin');
    await fillPassword(theirs, marked('synthetic forgotten'));
    await theirs.getByRole('button', { name: 'Create account' }).click();
    await expectPage(theirs, 'You are signed in');
    await connect(theirs, stack);
    await save(theirs, text);
    await expectSaved(theirs);

    await page.reload();
    await change(page, 'New sign-in link', adminPassword);
    await expect(page.getByText('Send this link to robin')).toBeVisible();
    await theirs.goto((await page.locator('code').textContent()) ?? '');
    await expectPage(theirs, 'Set a new password');
    await fillPassword(theirs, marked('synthetic new'));
    await theirs.getByRole('button', { name: 'Set the password' }).click();
    await expectPage(theirs, 'You are signed in');

    // The app has lost its access, not its key.
    await theirs.goto(stack.app);
    await expect(note(theirs)).toHaveCount(0);
  } finally {
    await other.close();
  }
});
