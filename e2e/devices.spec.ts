// SPDX-License-Identifier: AGPL-3.0-only

// Two devices of one person, each a browser profile of its own, and what opens the note on them.
import type { Browser, Page } from '@playwright/test';
import type { Stack } from './stack.ts';
import {
  allow,
  connect,
  expect,
  expectLoaded,
  expectSaved,
  expectStatus,
  join,
  load,
  manage,
  save,
  setUp,
  status,
  test,
  unlock,
} from './testing.ts';

const password = 'synthetic password of two devices';

/** Another browser, connected to the same account, still without the key. */
async function secondDevice(browser: Browser, stack: Stack): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await reconnect(page, stack);
  return page;
}
async function reconnect(page: Page, stack: Stack) {
  await page.goto(stack.url);
  if (page.url().includes('sign-in') || (await page.getByLabel('Username').isVisible())) {
    await page.getByLabel('Username').fill('synthetic');
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { name: 'You are signed in' })).toBeFocused();
  }
  await page.goto(stack.app);
  await page.getByLabel('Your server').fill(stack.url);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await allow(page, stack);
}

test('a second device joins by code, is signed out, and comes back with the recovery key', async ({
  page,
  browser,
  stack,
  problems,
}) => {
  await setUp(page, stack, password);
  await connect(page, stack);
  await save(page, 'from the first');
  await expectSaved(page);

  const second = await secondDevice(browser, stack);
  await manage(page, 'Let another device in');
  await join(second, await page.getByLabel('Code for the other device').inputValue());
  await expectLoaded(second, 'from the first');
  await save(second, 'from the second');
  await expectSaved(second);
  await load(page);
  await expectLoaded(page, 'from the second');

  await manage(page, 'Sign out all other devices');
  await expect(status(page)).toContainText('All other devices are signed out');
  const recoveryKey = await page.getByLabel('Recovery key').inputValue();
  await save(page, 'after the change');
  await expectSaved(page);
  await load(second);
  await expect(second.getByRole('alert')).toContainText('Your access has ended.');

  // It may connect again, but the key it has is the old one.
  await second.getByRole('button', { name: 'Connect', exact: true }).click();
  await allow(second, stack);
  await unlock(second);
  await expect(second.getByRole('alert')).toContainText('Another device has changed the key.');
  await join(second, recoveryKey);
  await expect(second.getByLabel('Your note')).toBeVisible();
  await load(second);
  await expect(second.getByText('after the change')).toBeVisible();
  await second.context().close();
  expectStatus(problems, 401);
  expectStatus(problems, 400);
});

test('a passkey opens the note after a reload', async ({ page, stack, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium can pretend to have a passkey.');
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('WebAuthn.enable');
  await devtools.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      ctap2Version: 'ctap2_1',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      hasPrf: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await setUp(page, stack);
  await connect(page, stack);
  await save(page, 'one');
  await expectSaved(page);
  await manage(page, 'Unlock with a passkey');
  await expect(status(page)).toContainText('From now on the passkey unlocks your note here.');
  await page.reload();
  await page.getByRole('button', { name: 'Use the passkey' }).click();
  await expectLoaded(page, 'one');
});

test('a passkey that cannot protect a key is refused', async ({ page, stack, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium can pretend to have a passkey.');
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('WebAuthn.enable');
  await devtools.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await setUp(page, stack);
  await connect(page, stack);
  await manage(page, 'Unlock with a passkey');
  await expect(page.getByRole('alert')).toContainText('Use the passphrase.');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Unlock' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use the passkey' })).toHaveCount(0);
});
