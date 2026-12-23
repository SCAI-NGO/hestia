// SPDX-License-Identifier: AGPL-3.0-only

// What the example app (keeper.ts) and the SDK (store.ts) keep in the browser: real IndexedDB, real tabs.
import type { Page } from '@playwright/test';
import {
  connect,
  expect,
  expectLoaded,
  expectSaved,
  load,
  marked,
  note,
  passphrase,
  save,
  setUp,
  status,
  test,
  unlock,
} from './testing.ts';

test('nothing the browser keeps opens the note, or shows it', async ({ page, stack }) => {
  const text = marked('A synthetic note');
  await setUp(page, stack);
  await connect(page, stack);
  await save(page, text);
  await expectSaved(page);
  const kept = await everythingKept(page);
  // The search works: it finds what does lie there.
  expect(kept).toContain('hestia-key-v1');
  expect(kept).toContain(stack.url);
  // No key either: whatever is wrapped is text, so there is no CryptoKey a script could use.
  for (const secret of [text, passphrase, 'CryptoKey']) expect(kept).not.toContain(secret);

  await page.reload();
  await expect(page.getByRole('button', { name: 'Unlock' })).toBeVisible();
  await expect(note(page)).toHaveCount(0);
  await page.getByLabel('Passphrase', { exact: true }).fill('something else');
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByRole('alert')).toHaveText('This is not the passphrase.');
  await unlock(page);
  await expectLoaded(page, text);
});

test('disconnecting in one tab disconnects the other', async ({ page, context, stack }) => {
  await setUp(page, stack);
  await connect(page, stack);
  await save(page, 'one');
  await expectSaved(page);
  const other = await context.newPage();
  await other.goto(stack.app);
  await unlock(other);
  await expectLoaded(other, 'one');
  await other.getByRole('button', { name: 'Disconnect' }).click();
  await expect(status(other)).toContainText('Disconnected.');

  await load(page);
  await expect(page.getByRole('alert')).toContainText('Your access has ended.');
});

test('two tabs that renew at once both stay signed in', async ({ page, context, stack, sent }) => {
  await setUp(page, stack);
  await connect(page, stack);
  await save(page, 'one');
  await expectSaved(page);
  const other = await context.newPage();
  await other.goto(stack.app);
  await unlock(other);
  await expectLoaded(other, 'one');
  const renewals = () => sent.filter((request) => request.includes('grant_type=refresh_token'));

  await expireAccess(page);
  // The first renewal gets no answer until the second tab wants one, too.
  stack.pause();
  await load(page);
  await load(other);
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const { held = [], pending = [] } = await navigator.locks.query();
        const count = (locks: LockInfo[]) =>
          locks.filter(({ name }) => name?.startsWith('hestia-refresh:')).length;
        return { held: count(held), waiting: count(pending) };
      }),
    )
    .toEqual({ held: 1, waiting: 1 });
  stack.resume();
  await expectLoaded(page, 'one');
  await expectLoaded(other, 'one');
  expect(renewals()).toHaveLength(1);

  // What was kept is the newest refresh token: a used one would end the access now.
  await expireAccess(page);
  await save(other, 'two');
  await expectSaved(other);
  expect(renewals()).toHaveLength(2);
  await load(page);
  await expectLoaded(page, 'two');
});

/** All of the page's databases and its sessionStorage, as text. */
function everythingKept(page: Page) {
  return page.evaluate(async () => {
    const kept: unknown[] = [{ ...sessionStorage }, { ...localStorage }];
    for (const name of ['notes-example', 'hestia-client']) {
      const opening = indexedDB.open(name);
      await new Promise((resolve) => {
        opening.onsuccess = resolve;
      });
      const reading = opening.result.transaction('entries').objectStore('entries').getAll();
      await new Promise((resolve) => {
        reading.onsuccess = resolve;
      });
      kept.push(reading.result);
      opening.result.close();
    }
    return JSON.stringify(kept, (_, value) => (value instanceof CryptoKey ? 'CryptoKey' : value));
  });
}

/** Makes the access token look expired, so that the SDK renews it before the next request. */
async function expireAccess(page: Page) {
  const changed = await page.evaluate(async () => {
    const opening = indexedDB.open('hestia-client');
    await new Promise((resolve) => {
      opening.onsuccess = resolve;
    });
    const db = opening.result;
    const transaction = db.transaction('entries', 'readwrite');
    let changed = 0;
    transaction.objectStore('entries').openCursor().onsuccess = ({ target }) => {
      const cursor = (target as IDBRequest<IDBCursorWithValue | null>).result;
      if (!cursor) return;
      if (String(cursor.key).startsWith('tokens:')) {
        cursor.update({ ...cursor.value, expiresAt: 0 });
        changed++;
      }
      cursor.continue();
    };
    await new Promise((resolve) => {
      transaction.oncomplete = resolve;
    });
    db.close();
    return changed;
  });
  expect(changed).toBe(1);
}
