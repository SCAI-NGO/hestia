// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test';
import { appDomain, holds } from './stack.ts';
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
  noNote,
  note,
  save,
  setUp,
  status,
  test,
  unlock,
  username,
  warning,
} from './testing.ts';

test('set up, connect, save, reload, load', async ({ page, stack }) => {
  const text = marked('A synthetic note, with ümlauts and 🦊');
  await setUp(page, stack);
  await connect(page, stack);

  // The answer has left the address, so a reload does not use it twice; nor do Back and Forward.
  await expect(page).toHaveURL(`${stack.app}/`);
  await page.reload();
  await unlock(page);
  await expect(status(page)).toHaveText(noNote);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`^${stack.url}/oauth/authorize`));
  await page.goForward();
  await expect(page.getByText(`Connected to ${stack.url}`)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await unlock(page);

  await save(page, text);
  await expectSaved(page);
  await page.reload();
  await unlock(page);
  await expectLoaded(page, text);
  await load(page);
  await expectLoaded(page, text);
});

test('a restart of the server in between changes nothing', async ({ page, stack }) => {
  const text = marked('Before the restart');
  await setUp(page, stack);
  await connect(page, stack);
  await save(page, text);
  await expectSaved(page);

  await stack.restart();
  await page.reload();
  await unlock(page);
  await expectLoaded(page, text);
  await save(page, 'After the restart');
  await expectSaved(page);
  await page.goto(stack.url);
  await expectPage(page, 'You are signed in');
});

test('declining returns to the app, which says so', async ({ page, stack }) => {
  await setUp(page, stack);
  await askToConnect(page, stack);
  await page.getByRole('button', { name: 'Decline' }).click();
  await expect(status(page)).toHaveText('You declined, so nothing was connected.');
  await expect(page).toHaveURL(`${stack.app}/`);
  await expect(page.getByRole('button', { name: 'Connect', exact: true })).toBeVisible();
  await expect(note(page)).toHaveCount(0);
});

test('the server never saw the note', async ({ page, stack, sent }) => {
  const first = marked('first');
  const second = marked('second');
  await setUp(page, stack);
  await connect(page, stack);
  await save(page, first);
  await expectSaved(page);
  await save(page, second);
  await expectSaved(page);
  await page.reload();
  await unlock(page);
  await expectLoaded(page, second);

  // The search works: it finds what the server does know, in the files and in what was sent.
  expect(stack.find(appDomain)).toContainEqual(expect.stringMatching(/^control\.sqlite/));
  expect(sent.join('\n')).toContain(appDomain);
  for (const text of [first, second]) {
    const [, marker = ''] = text.split(' ');
    expect(stack.find(marker)).toEqual([]);
    expect(sent.filter((request) => holds(Buffer.from(request), marker))).toEqual([]);
  }
});

test('nor the password', async ({ page, stack, sent }) => {
  const marker = marked('').trim();
  const password = `synthetic ${marker}`;
  await setUp(page, stack, password);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expectPage(page, 'Sign in');
  // As a phone's keyboard likes to write it.
  await page.getByLabel('Username').fill('Synthetic ');
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expectPage(page, 'You are signed in');

  expect(stack.find(username)).toContainEqual(expect.stringMatching(/^control\.sqlite/));
  expect(sent.join('\n')).toContain(`"username":"${username}"`);
  expect(stack.find(marker)).toEqual([]);
  expect(sent.filter((request) => holds(Buffer.from(request), marker))).toEqual([]);
});

test('an app that is removed on Hestia’s page is out, and can be let in again', async ({
  page,
  stack,
  problems,
}) => {
  const text = marked('Stays where it is');
  await setUp(page, stack);
  await connect(page, stack);
  await save(page, text);
  await expectSaved(page);

  const hestia = await page.context().newPage();
  await hestia.goto(stack.url);
  await hestia.getByRole('button', { name: `Remove ${stack.app}` }).click();
  await hestia.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(hestia.getByText('No app can reach your data.')).toBeVisible();

  await load(page);
  await expect(page.getByRole('button', { name: 'Connect', exact: true })).toBeVisible();
  await askToConnect(page, stack);
  await allow(page, stack);
  await unlock(page);
  await expectLoaded(page, text);
  // At the end, since the browser may report them late.
  expectStatus(problems, 401);
  expectStatus(problems, 400);
});

test('a second origin on the same domain meets the warning', async ({ page, stack }) => {
  await setUp(page, stack);
  await connect(page, stack);
  await askToConnect(page, stack, stack.secondApp);
  await expect(warning(page)).toBeVisible();
  await expect(
    page.getByText(
      `${stack.secondApp} will be able to read and change everything ${stack.app} has stored.`,
    ),
  ).toBeVisible();
});

test.describe('with another domain', () => {
  test.use({ secondDomain: 'example.other' });

  test('an app with another domain reads nothing of the first', async ({ page, stack }) => {
    await setUp(page, stack);
    await connect(page, stack);
    await save(page, 'Only for the first app');
    await expectSaved(page);
    const first = await nextRead(page, () => load(page));

    const other = await page.context().newPage();
    await connect(other, stack, stack.secondApp);
    const second = await nextRead(other, () => load(other));

    // The other app's own key would lead it to another record anyway, so it asks for exactly the first one's.
    const read = (from: Page, token: string) =>
      send(from, `${stack.url}/api/v1/records/get`, token, first.body);
    expect((await read(page, first.token)).records).toMatchObject([{ seq: 1 }]);
    expect((await read(other, second.token)).records).toEqual([null]);

    // Nor can it write there: what it writes under the same names is a record of its own.
    const item = { base: 0, rev: 7, deleted: false, envelope: 1, body: 'AAAA' };
    const items = first.body.records.map((names) => ({ ...names, ...item }));
    const written = await send(other, `${stack.url}/api/v1/records/batch`, second.token, { items });
    expect(written.results).toMatchObject([{ status: 'ok' }]);
    await load(page);
    await expectLoaded(page, 'Only for the first app');
  });
});

test('a second tab saves first: the first asks which text to keep', async ({
  page,
  stack,
  problems,
}) => {
  await setUp(page, stack);
  await connect(page, stack);
  await save(page, 'one');
  await expectSaved(page);
  const second = await page.context().newPage();
  await second.goto(stack.app);
  await unlock(second);
  await expectLoaded(second, 'one');
  await save(second, 'two');
  await expectSaved(second);

  await save(page, 'three');
  await expect(page.getByRole('heading', { name: 'Two versions of your note' })).toBeVisible();
  await expect(page.getByLabel('On the server')).toHaveValue('two');
  await expect(note(page)).toHaveValue('three');
  // Nothing has been overwritten yet.
  await load(second);
  await expectLoaded(second, 'two');

  await page.getByRole('button', { name: 'Keep mine' }).click();
  await expectSaved(page);
  await load(second);
  await expectLoaded(second, 'three');
  expectStatus(problems, 409);
});

// Every test here fails if any page reports an error. This one adds the pages the others don't open.
test('no page causes a content policy error', async ({ page, stack, problems }) => {
  await setUp(page, stack);
  await page.goto(`${stack.url}/oauth/authorize?client_id=unknown`);
  await expectPage(page, "This request can't be answered");
  expectStatus(problems, 400);
  await connect(page, stack);
  expect(problems).toEqual([]);

  // The watch works, on both origins: a script written into the page is refused and noticed.
  for (const address of [stack.app, stack.url]) {
    await page.goto(address);
    await page.evaluate(() => {
      const script = document.createElement('script');
      script.textContent = 'window.name = "ran"';
      document.body.append(script);
    });
    await expect
      .poll(() => problems)
      .toContainEqual(expect.stringMatching(/^Refused by the policy: script-src/));
    expect(await page.evaluate(() => window.name)).toBe('');
    problems.length = 0;
  }
});

/** What the page sends when it reads its record. */
async function nextRead(page: Page, act: () => Promise<void>) {
  const [request] = await Promise.all([
    page.waitForRequest((r) => r.url().endsWith('/records/get') && r.method() === 'POST'),
    act(),
  ]);
  const { authorization = '' } = await request.allHeaders();
  const body: { records: { collection: string; id: string }[] } = request.postDataJSON();
  return { token: authorization, body };
}

/** A request the app itself would not make, from its page. */
function send(page: Page, url: string, authorization: string, body: unknown) {
  return page.evaluate(
    async ([url, Authorization, body]) => {
      const headers = { Authorization, 'Content-Type': 'application/json' };
      return (await fetch(url, { method: 'POST', headers, body })).json();
    },
    [url, authorization, JSON.stringify(body)] as const,
  );
}
