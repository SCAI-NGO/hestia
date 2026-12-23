// SPDX-License-Identifier: AGPL-3.0-only

// The playground against a real server: several devices in one browser, each a tab.
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import type { Stack } from './stack.ts';
import { expect, expectPage, expectStatus, marked, setUp, signIn, test } from './testing.ts';

const password = 'synthetic password of the playground';
const passphrase = 'synthetic correct horse';
const panel = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const text = (page: Page, words: string) =>
  panel(page, 'Notes').getByRole('paragraph').filter({ hasText: words });

/** From the playground to Hestia and back. `signedOut`: Hestia asks for the password first. */
async function connect(page: Page, stack: Stack, signedOut = false) {
  await page.getByLabel('Your server').fill(stack.url);
  await press(page, 'Connect');
  if (signedOut) {
    await expectPage(page, 'Sign in');
    await signIn(page, password);
  }
  await expectPage(page, 'Let this app in?');
  await press(page, 'Allow');
  await expect(page.getByText(`Connected to ${stack.url}`)).toBeVisible();
}

async function enter(page: Page, button: string, code?: string) {
  if (code) await page.getByLabel(/^(Code from the other device|Your recovery key)$/).fill(code);
  await page.getByLabel('Passphrase for this device').fill(passphrase);
  await page.getByLabel('The same again').fill(passphrase);
  await press(page, button);
  await expect(panel(page, 'Notes')).toBeVisible();
}

async function firstDevice(page: Page, stack: Stack) {
  await setUp(page, stack, password);
  await page.goto(stack.playground);
  await connect(page, stack);
  await enter(page, 'Create the vault');
}

/** Shows the code on `page` and takes it to a new tab. */
async function secondDevice(page: Page, stack: Stack): Promise<Page> {
  const opened = page.context().waitForEvent('page');
  await page.getByRole('link', { name: 'Open device 2 in a new tab' }).click();
  const second = await opened;
  await connect(second, stack);
  await expect(second.getByText('Device 2', { exact: true })).toBeVisible();
  await manage(page);
  await press(page, 'Add a device');
  const code = await page.getByText(/^hestia-device:/).innerText();
  await second.getByLabel('Another device has it').check();
  await enter(second, 'Add this device', code);
  await expect(panel(page, 'Vault').getByRole('status')).toHaveText('The new device has the key.');
  return second;
}

async function manage(page: Page) {
  const field = page.getByLabel('Passphrase, to show that it is you');
  if (!(await field.isVisible())) await page.getByText('Manage the vault').click();
  await field.fill(passphrase);
}

async function write(page: Page, words: string) {
  await page.getByLabel('New note').fill(words);
  await panel(page, 'Notes').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(text(page, words)).toBeVisible();
}

test('a note reaches the other device by itself, and a conflict asks', async ({
  page,
  stack,
  sent,
  problems,
}) => {
  await firstDevice(page, stack);
  const secret = marked('made up');
  await write(page, secret);
  const second = await secondDevice(page, stack);
  await expect(text(second, secret)).toBeVisible();

  await press(page, 'Edit');
  await page.getByLabel('Your change').fill('from the first');
  await press(second, 'Edit');
  await second.getByLabel('Your change').fill('from the second');
  await press(second, 'Save the change');
  await expect(text(second, 'from the second')).toBeVisible();
  await press(page, 'Save the change');
  await expect(page.getByRole('heading', { name: 'Changed on another device' })).toBeVisible();
  await expect(page.getByLabel('On the server')).toHaveValue('from the second');
  await press(page, 'Keep mine');
  await expect(text(second, 'from the first')).toBeVisible();

  await press(second, 'Compare with the server');
  await expect(panel(second, 'Sync').getByRole('status')).toContainText('1 the same');
  await press(second, 'Delete');
  await expect(text(page, 'from the first')).toHaveCount(0);

  expect(sent.length).toBeGreaterThan(10);
  expect(sent.filter((request) => request.includes(secret))).toEqual([]);
  expect(stack.find(secret)).toEqual([]);
  expectStatus(problems, 409);
});

test('the vault is locked after a reload, and a draft waits in it', async ({ page, stack }) => {
  await firstDevice(page, stack);
  await write(page, 'one');
  await page.getByLabel('New note').fill('half a sentence');
  await expect
    .poll(() => page.evaluate(draftIn, 'hestia-playground-1'), 'a draft, and not in the open')
    .toBe('sealed');
  await page.reload();
  await expect(panel(page, 'Notes')).toHaveCount(0);
  await page.getByLabel('Passphrase of this device').fill(passphrase);
  await press(page, 'Unlock');
  await expect(text(page, 'one')).toBeVisible();
  await expect(page.getByLabel('New note')).toHaveValue('half a sentence');
});

test('a hundred notes at once arrive, and go again', async ({ page, stack }) => {
  await firstDevice(page, stack);
  await press(page, 'Write 100 notes at once');
  await expect(page.getByText('The latest 20 of 100 notes.')).toBeVisible();
  await press(page, 'Delete all notes');
  await press(page, 'Yes, delete all notes');
  await expect(page.getByText('All notes are deleted.')).toBeVisible();
});

test('a file breaks off, goes on, and is the same on the other device', async ({ page, stack }) => {
  await firstDevice(page, stack);
  const second = await secondDevice(page, stack);
  const content = randomBytes(12 * 1024 * 1024);
  const files = panel(page, 'Files');
  await files.getByLabel('A made-up file').setInputFiles({
    name: 'synthetic.bin',
    mimeType: 'application/octet-stream',
    buffer: content,
  });

  // The third part waits until the person has stopped it.
  const uploads = `${stack.url}/api/v1/blobs/*`;
  let parts = 0;
  await page.route(uploads, async (route) => {
    if (route.request().method() === 'PATCH' && ++parts === 3) return;
    await route.continue();
  });
  await press(page, 'Send');
  await expect.poll(() => parts).toBe(3);
  await press(page, 'Break off');
  await expect(files.getByRole('alert')).toHaveText('Stopped.');
  await page.unroute(uploads);
  await press(page, 'Go on');
  await expect(files.getByRole('status')).toHaveText('synthetic.bin is stored, encrypted.');

  const there = panel(second, 'Files');
  await expect(there.getByText('12.0 MiB')).toBeVisible();
  await press(second, 'Look inside');
  await expect(there.locator('pre.wrap')).toHaveText(
    content
      .subarray(0, 64)
      .toString('hex')
      .replace(/(..)(?!$)/g, '$1 '),
  );
  const downloading = second.waitForEvent('download');
  await press(second, 'Download');
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('synthetic.bin');
  expect((await readFile(await download.path())).equals(content)).toBe(true);
  await there.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(files.getByText('12.0 MiB')).toHaveCount(0);
  // The record goes first, so the first device knows before the second has finished.
  await expect(there.getByRole('status')).toHaveText('synthetic.bin is deleted, on all devices.');
});

test('removing the other devices shuts them out, and the new recovery key lets them in', async ({
  page,
  stack,
  problems,
}) => {
  await firstDevice(page, stack);
  await write(page, 'before');
  const second = await secondDevice(page, stack);
  await manage(page);
  await press(page, 'Remove all other devices');
  await press(page, 'Yes, remove all other devices');
  const recoveryKey = await panel(page, 'Vault').locator('.decision .code').innerText();
  await write(page, 'after');

  await press(second, 'Look now').catch(() => {
    // The live signal has ended as well, so the page may have noticed by itself.
  });
  await expect(second.getByRole('button', { name: 'Connect' })).toBeVisible();
  await connect(second, stack, true);
  await second.getByLabel('Passphrase of this device').fill(passphrase);
  await press(second, 'Unlock');
  await expect(second.getByRole('alert')).toContainText('has changed the key');
  await second.getByLabel('Recovery key', { exact: true }).check();
  await enter(second, 'Restore the vault', recoveryKey);
  await expect(text(second, 'before')).toBeVisible();
  await expect(text(second, 'after')).toBeVisible();
  expectStatus(problems, 401);
  expectStatus(problems, 400);
});

/** Whether the store of a device holds a draft, and in what form. Runs in the page. */
function draftIn(database: string): Promise<string> {
  return new Promise((resolve) => {
    const opening = indexedDB.open(database);
    opening.onsuccess = () => {
      const reading = opening.result.transaction('entries').objectStore('entries').get('draft');
      reading.onsuccess = () => {
        opening.result.close();
        const { result } = reading;
        if (!(result instanceof Uint8Array)) return resolve(result === undefined ? 'none' : 'open');
        resolve(new TextDecoder().decode(result).includes('half') ? 'open' : 'sealed');
      };
    };
  });
}
