// SPDX-License-Identifier: AGPL-3.0-only

// What the example app (keeper.ts) and the SDK (store.ts) keep in the browser: real IndexedDB, real tabs.
import type { Page } from '@playwright/test';
import {
  connect,
  expect,
  expectLoaded,
  expectSaved,
  load,
  save,
  setUp,
  status,
  test,
} from './testing.ts';

/** What the tests put into a page. */
declare global {
  interface Window {
    letGo?: () => void;
    asked?: boolean;
  }
}

test('the key and what the browser has seen survive a reload', async ({ page, stack }) => {
  await setUp(page, stack);
  await connect(page, stack);
  await save(page, 'one');
  await expectSaved(page, 1);
  await save(page, 'two');
  await expectSaved(page, 2);
  const before = await kept(page);
  expect(before).toMatchObject({ extractable: false, seen: 2, issued: 2 });
  await page.reload();
  await expectLoaded(page, 2, 'two');
  expect(await kept(page)).toEqual(before);
});

test('two tabs on a first visit agree on one key', async ({ page, context, stack }) => {
  await setUp(page, stack);
  await connect(page, stack);
  // Connected, but without a key, as on a first visit: only so can both tabs use theirs without being reloaded.
  await page.goto(`${stack.app}/blank`);
  await holdKeeperEmpty(page);

  await context.addInitScript(() => {
    const { transaction } = IDBDatabase.prototype;
    IDBDatabase.prototype.transaction = function (...args) {
      window.asked = true;
      return transaction.apply(this, args);
    };
  });
  const tabs = [await context.newPage(), await context.newPage()] as const;
  for (const tab of tabs) await tab.goto(stack.app);
  // Both want the key while there is none yet; now they may.
  for (const tab of tabs) await tab.waitForFunction(() => window.asked);
  await page.evaluate(() => window.letGo?.());

  for (const tab of tabs) {
    await expect(status(tab)).toHaveText('This browser has no note on the server yet.');
  }
  await save(tabs[0], 'from the first tab');
  await expectSaved(tabs[0], 1);
  await load(tabs[1]);
  await expectLoaded(tabs[1], 1, 'from the first tab');
});

test('disconnecting in one tab disconnects the other', async ({ page, context, stack }) => {
  await setUp(page, stack);
  await connect(page, stack);
  await save(page, 'one');
  await expectSaved(page, 1);
  const other = await context.newPage();
  await other.goto(stack.app);
  await expectLoaded(other, 1, 'one');
  await other.getByRole('button', { name: 'Disconnect' }).click();
  await expect(status(other)).toContainText('Disconnected.');

  await load(page);
  await expect(page.getByRole('alert')).toContainText('Your access has ended.');
});

test('two tabs that renew at once both stay signed in', async ({ page, context, stack, sent }) => {
  await setUp(page, stack);
  await connect(page, stack);
  await save(page, 'one');
  await expectSaved(page, 1);
  const other = await context.newPage();
  await other.goto(stack.app);
  await expectLoaded(other, 1, 'one');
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
  await expectLoaded(page, 1, 'one');
  await expectLoaded(other, 1, 'one');
  expect(renewals()).toHaveLength(1);

  // What was kept is the newest refresh token: a used one would end the access now.
  await expireAccess(page);
  await save(other, 'two');
  await expectSaved(other, 2);
  expect(renewals()).toHaveLength(2);
  await load(page);
  await expectLoaded(page, 2, 'two');
});

/** What the example app keeps, as far as a page may see it. */
function kept(page: Page) {
  return page.evaluate(async () => {
    const opening = indexedDB.open('notes-example');
    await new Promise((resolve) => {
      opening.onsuccess = resolve;
    });
    const entries = opening.result.transaction('entries').objectStore('entries');
    const read = <T>(name: string) =>
      new Promise<T>((resolve) => {
        const reading: IDBRequest<T> = entries.get(name);
        reading.onsuccess = () => resolve(reading.result);
      });
    const vault = await read<{ id: Uint8Array; key: CryptoKey }>('vault');
    const seen = await read<number>('seen');
    const issued = await read<number>('issued');
    opening.result.close();
    return { id: [...vault.id], extractable: vault.key.extractable, seen, issued };
  });
}

/** Empties what the example app keeps but for the server's address, and lets nobody else at it until `letGo`. */
function holdKeeperEmpty(page: Page) {
  return page.evaluate(async () => {
    const opening = indexedDB.open('notes-example');
    await new Promise((resolve) => {
      opening.onsuccess = resolve;
    });
    const db = opening.result;
    const entries = db.transaction('entries', 'readwrite').objectStore('entries');
    let holding = true;
    window.letGo = () => {
      holding = false;
    };
    // A transaction lasts as long as there is something to do in it.
    const again = () => {
      if (holding) entries.get('server').onsuccess = again;
      else db.close();
    };
    await new Promise((resolve) => {
      for (const name of ['vault', 'seen', 'issued']) entries.delete(name);
      entries.get('server').onsuccess = () => {
        resolve(undefined);
        again();
      };
    });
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
