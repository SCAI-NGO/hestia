// SPDX-License-Identifier: AGPL-3.0-only

// What the tests share: a stack for each, a watch over every page, and the steps a person takes.
import { randomUUID } from 'node:crypto';
import { test as base, expect, type Page } from '@playwright/test';
import { Stack } from './stack.ts';

export { expect };

interface Fixtures {
  /** The domain of the second app; `test.use` changes it. */
  secondDomain: string | undefined;
  stack: Stack;
  /** Everything the browser has sent to Hestia, each request as its address and body. */
  sent: string[];
  /** Whatever went wrong on any page. A test fails if anything is left in it at its end. */
  problems: string[];
}

export const test = base.extend<Fixtures>({
  secondDomain: [undefined, { option: true }],
  stack: async ({ secondDomain }, use, { parallelIndex }) => {
    const stack = await Stack.start(parallelIndex, secondDomain);
    await use(stack);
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
        if (message.type() === 'error') problems.push(message.text());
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

/** Opens the app at `app` and goes from there to Hestia's question. */
export async function askToConnect(page: Page, stack: Stack, app = stack.app) {
  await page.goto(app);
  await page.getByLabel('Your server').fill(stack.url);
  await page.getByRole('button', { name: 'Connect' }).click();
  await expectPage(page, 'Let this app in?');
  await expect(page.getByText(app, { exact: true }).first()).toBeVisible();
}

export const warning = (page: Page) =>
  page.getByRole('heading', { name: 'Another address uses this domain' });

/** From the app to Hestia and back, connected. */
export async function connect(page: Page, stack: Stack, app = stack.app) {
  await askToConnect(page, stack, app);
  await expect(warning(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Allow' }).click();
  await expect(page.getByText(`Connected to ${stack.url}`)).toBeVisible();
  await expect(status(page)).toHaveText('This browser has no note on the server yet.');
}

export const status = (page: Page) => page.getByRole('status');
export const note = (page: Page) => page.getByLabel('Your note');

export async function save(page: Page, text: string) {
  await note(page).fill(text);
  await page.getByRole('button', { name: 'Save' }).click();
}

export const load = (page: Page) => page.getByRole('button', { name: 'Load' }).click();

/** That the page shows `text`, and has it from the server. */
export async function expectLoaded(page: Page, revision: number, text: string) {
  await expect(status(page)).toHaveText(`Loaded revision ${revision}.`);
  await expect(note(page)).toHaveValue(text);
}

export const expectSaved = (page: Page, revision: number) =>
  expect(status(page)).toHaveText(`Saved, encrypted, as revision ${revision}.`);
