// SPDX-License-Identifier: AGPL-3.0-only

// What the tests share: a stack for each, a watch over every page, and the steps a person takes.
import { randomUUID } from 'node:crypto';
import { test as base, expect, type Page } from '@playwright/test';
import { Stack } from './stack.ts';

export { expect };

interface Fixtures {
  /** The domain of the second app; `test.use` changes it. */
  secondDomain: string | undefined;
  /** Whether the home link's relay runs as well; `test.use` changes it. */
  relay: boolean;
  /** Whether several people share the server; `test.use` changes it. */
  group: boolean;
  stack: Stack;
  /** Everything the browser has sent to Hestia, each request as its address and body. */
  sent: string[];
  /** Whatever went wrong on any page. A test fails if anything is left in it at its end. */
  problems: string[];
}

export const test = base.extend<Fixtures>({
  secondDomain: [undefined, { option: true }],
  relay: [false, { option: true }],
  group: [false, { option: true }],
  stack: async ({ context, secondDomain, relay, group }, use, { parallelIndex }) => {
    const stack = await Stack.start(parallelIndex, secondDomain, relay, group);
    await use(stack);
    // First, or a page with an open line reports the end of the server as a problem of its own.
    for (const page of context.pages()) await page.close();
    await stack.stop();
  },
  sent: async ({ context, stack }, use) => {
    const sent: string[] = [];
    context.on('request', (request) => {
      if (!request.url().startsWith(`${stack.url}/`)) return;
      sent.push(`${request.url()} ${request.postDataBuffer()?.toString() ?? ''}`);
    });
    await use(sent);
  },
  problems: [
    async ({ context }, use) => {
      const problems: string[] = [];
      context.on('console', (message) => {
        if (message.type() !== 'error') return;
        // Without the query, which can carry a code.
        const [from] = message.location().url.split('?');
        problems.push(`${message.text()} at ${from}`);
      });
      context.on('weberror', (error) => problems.push(String(error.error())));
      // Not every browser reports a violation as an error in the console.
      await context.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', (event) => {
          console.error(`Refused by the policy: ${event.violatedDirective} ${event.blockedURI}`);
        });
      });
      await use(problems);
      expect(problems, 'errors on the pages').toEqual([]);
    },
    { auto: true },
  ],
});

/**
 * Takes out the browser's note that a request was answered with `status`, where a test means that to happen. Some
 * browsers write one, others don't.
 */
export function expectStatus(problems: string[], status: number): void {
  const others = problems.filter((problem) => !problem.includes(`with a status of ${status} (`));
  problems.splice(0, problems.length, ...others);
}

/** A text nobody else writes. */
export const marked = (words: string) => `${words} ${randomUUID()}`;

export const username = 'synthetic';

/**
 * That one of Hestia's pages is there and ready. Each takes the focus to its heading when it appears; whatever is
 * typed before that would lose the field half way.
 */
export const expectPage = (page: Page, title: string) =>
  expect(page.getByRole('heading', { name: title })).toBeFocused();

export async function setUp(page: Page, stack: Stack, password = marked('synthetic password')) {
  await page.goto(stack.url);
  await expect(page).toHaveURL(`${stack.url}/setup`);
  await expectPage(page, 'Create your account');
  await page.getByLabel('Setup token').fill(await stack.setupToken());
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Password again').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expectPage(page, 'You are signed in');
}

/** On Hestia's page, wherever it was asked for. */
export async function signIn(page: Page, password: string) {
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/** Opens the app at `app` and goes from there to Hestia's question. */
export async function askToConnect(page: Page, stack: Stack, app = stack.app) {
  await page.goto(app);
  await page.getByLabel('Your server').fill(stack.url);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expectPage(page, 'Let this app in?');
  await expect(page.getByText(app, { exact: true }).first()).toBeVisible();
}

export const warning = (page: Page) =>
  page.getByRole('heading', { name: 'Another address uses this domain' });

/** From the app to Hestia and back, connected. */
export async function connect(page: Page, stack: Stack, app = stack.app) {
  await askToConnect(page, stack, app);
  await expect(warning(page)).toHaveCount(0);
  await allow(page, stack);
  await createVault(page);
}

export async function allow(page: Page, stack: Stack) {
  await page.getByRole('button', { name: 'Allow' }).click();
  await expect(page.getByText(`Connected to ${stack.url}`)).toBeVisible();
}

export const passphrase = 'synthetic correct horse';

/** On the person's first device. */
export async function createVault(page: Page) {
  await page.getByLabel('Passphrase', { exact: true }).fill(passphrase);
  await page.getByLabel('Passphrase again').fill(passphrase);
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(status(page)).toHaveText(noNote);
}
export const noNote = 'There is no note on the server yet.';

/** After every page load. */
export async function unlock(page: Page) {
  await page.getByLabel('Passphrase', { exact: true }).fill(passphrase);
  await page.getByRole('button', { name: 'Unlock' }).click();
}

/** Presses a button under “Your devices and keys”, which want the passphrase each time. */
export async function manage(page: Page, button: string) {
  const field = page.getByLabel('Your passphrase');
  const closed = page.getByText('Your devices and keys');
  await expect(closed).toBeVisible();
  if (!(await field.isVisible())) await closed.click();
  await field.fill(passphrase);
  await page.getByRole('button', { name: button }).click();
}

/** Brings the key to a browser that is connected already. */
export async function join(page: Page, code: string) {
  const field = page.getByLabel('Code or recovery key');
  const other = page.getByRole('button', { name: 'I have a note on another device' });
  await expect(field.or(other)).toBeVisible();
  if (await other.isVisible()) await other.click();
  await field.fill(code);
  await page.getByLabel('Passphrase for this browser').fill(passphrase);
  await page.getByRole('button', { name: 'Join' }).click();
}

export const status = (page: Page) => page.getByRole('status');
export const note = (page: Page) => page.getByLabel('Your note');

export async function save(page: Page, text: string) {
  await note(page).fill(text);
  await page.getByRole('button', { name: 'Save' }).click();
}

export const load = (page: Page) => page.getByRole('button', { name: 'Load' }).click();

/** That the page shows `text`, and has it from the server. */
export async function expectLoaded(page: Page, text: string) {
  await expect(status(page)).toHaveText('Loaded from your server.');
  await expect(note(page)).toHaveValue(text);
}

export const expectSaved = (page: Page) => expect(status(page)).toHaveText('Saved, encrypted.');
