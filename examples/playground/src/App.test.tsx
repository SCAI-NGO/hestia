// @vitest-environment jsdom
// SPDX-License-Identifier: Apache-2.0

import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TokenStore, VaultState } from 'hestia-client';
import { HestiaError } from 'hestia-client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { App } from './App.tsx';
import { Activity } from './activity.ts';
import { type FakeDevice, FakeServer } from './testing.ts';

let server: FakeServer;
let person: ReturnType<typeof userEvent.setup>;
beforeEach(() => {
  entries.clear();
  server = new FakeServer();
  person = userEvent.setup();
});
afterEach(cleanup);

const entries = new Map<string, unknown>();
const storage: TokenStore = {
  get: async (key) => entries.get(key),
  set: async (key, value) => void entries.set(key, value),
  delete: async (key) => void entries.delete(key),
};

async function open(state: VaultState = 'unlocked', device?: FakeDevice): Promise<FakeDevice> {
  const hestia = device ?? (await server.device(state));
  const connection = { hestia, server: 'https://hestia.example', signedIn: true, vault: state };
  render(
    <App
      device={1}
      connection={connection}
      create={() => hestia}
      activity={new Activity()}
      storage={storage}
    />,
  );
  return hestia;
}
const panel = (name: string) => within(screen.getByRole('region', { name }));
const press = (name: string, where: Pick<typeof screen, 'getByRole'> = screen) =>
  person.click(where.getByRole('button', { name }));
const passphrase = 'synthetic passphrase';

test('the first device: a vault, a note, locked and opened again', async () => {
  await open('none');
  expect(screen.queryByRole('region', { name: 'Notes' })).toBeNull();
  await person.type(screen.getByLabelText('Passphrase for this device'), passphrase);
  await person.type(screen.getByLabelText('The same again'), 'synthetic typo');
  await press('Create the vault');
  expect(screen.getByRole('alert').textContent).toBe('The two passphrases differ.');
  await person.clear(screen.getByLabelText('The same again'));
  await person.type(screen.getByLabelText('The same again'), passphrase);
  await press('Create the vault');

  await person.type(await screen.findByLabelText('New note'), 'made up');
  await press('Save');
  expect(await screen.findByText('made up', { selector: 'p' })).toBeTruthy();
  await press('Lock');
  expect(screen.queryByText('made up')).toBeNull();
  await person.type(screen.getByLabelText('Passphrase of this device'), 'not the right one');
  await press('Unlock');
  expect(screen.getByRole('alert').textContent).toBe('wrong_passphrase');
  await person.clear(screen.getByLabelText('Passphrase of this device'));
  await person.type(screen.getByLabelText('Passphrase of this device'), passphrase);
  await press('Unlock');
  expect(await screen.findByText('made up', { selector: 'p' })).toBeTruthy();
});

test('a new device joins with a code, and the old one says so', async () => {
  await open();
  await person.click(screen.getByText('Manage the vault'));
  await person.type(
    screen.getByLabelText('Passphrase, to show that it is you'),
    'synthetic passphrase',
  );
  await press('Add a device');
  const code = (await screen.findByText(/^CODE-/)).textContent ?? '';
  expect(screen.getByRole('img', { name: 'QR code for the new device' })).toBeTruthy();
  cleanup();

  const two = await open('none');
  await person.click(screen.getByLabelText('Another device has it'));
  // The other page is gone, and its code with it.
  await person.type(screen.getByLabelText('Code from the other device'), code);
  await person.type(screen.getByLabelText('Passphrase for this device'), passphrase);
  await person.type(screen.getByLabelText('The same again'), passphrase);
  await waitFor(() => expect(server.codes.size).toBe(0), { timeout: 3000 });
  await press('Add this device');
  expect(screen.getByRole('alert').textContent).toBe('bad_code');
  expect(await two.vault.state()).toBe('none');
});

test('a vault for other data is locked, until the person moves it', async () => {
  const hestia = await server.device();
  hestia.otherData = true;
  await open('unlocked', hestia);
  expect(await screen.findByText(/for other data/)).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Notes' })).toBeNull();
  const field = screen.getByLabelText('Passphrase of this device');
  await person.type(field, 'not the right one');
  await press('It is mine: move my vault here');
  expect(await screen.findByText('wrong_passphrase')).toBeTruthy();
  await person.clear(field);
  await person.type(field, passphrase);
  await press('It is mine: move my vault here');
  expect(await screen.findByLabelText('New note')).toBeTruthy();
  expect(screen.queryByText(/for other data/)).toBeNull();
});

test('removing the other devices asks first and shows the new recovery key', async () => {
  await open();
  await person.click(screen.getByText('Manage the vault'));
  await person.type(screen.getByLabelText('Passphrase, to show that it is you'), passphrase);
  await press('Remove all other devices');
  expect(server.vault?.recoveryKey).toBeUndefined();
  await press('Yes, remove all other devices');
  expect((await screen.findByText(/^RECOVERY-/)).textContent).toBe(server.vault?.recoveryKey);
});

test.each([
  ['Keep mine', 'mine'],
  ['Keep theirs', 'theirs'],
])('a note changed on two devices asks: %s', async (choice, kept) => {
  const other = await server.device();
  const at = { collection: 'notes', key: 'a' };
  await other.records.write([{ ...at, base: 0, value: { text: 'base' } }]);
  await open();
  const notes = panel('Notes');
  await person.click(await notes.findByRole('button', { name: 'Edit' }));
  await other.records.write([{ ...at, base: 2, value: { text: 'theirs' } }]);
  await person.clear(notes.getByLabelText('Your change to revision 2'));
  await person.type(notes.getByLabelText('Your change to revision 2'), 'mine');
  await press('Save the change', notes);
  expect(await notes.findByRole('heading', { name: 'Changed on another device' })).toBeTruthy();
  await press(choice, notes);
  expect(await notes.findByText(kept, { selector: 'p' })).toBeTruthy();
  const { records } = await other.records.get([at]);
  expect(records[0]).toMatchObject({ value: { text: kept } });
});

test('what is being changed does not vanish when another device deletes it', async () => {
  const other = await server.device();
  const at = { collection: 'notes', key: 'a' };
  await other.records.write([{ ...at, base: 0, value: { text: 'base' } }]);
  await open();
  const notes = panel('Notes');
  await person.click(await notes.findByRole('button', { name: 'Edit' }));
  await person.type(notes.getByLabelText('Your change to revision 2'), ' and more');
  await other.records.write([{ ...at, base: 2, deleted: true }]);
  await waitFor(() => expect(panel('Sync').getByText('2')).toBeTruthy());
  await press('Save the change', notes);
  expect((await notes.findByRole('alert')).textContent).toContain('deleted there');
  await press('Keep mine', notes);
  expect(await notes.findByText('base and more', { selector: 'p' })).toBeTruthy();
});

test('a file goes up, is looked into and deleted', async () => {
  await open();
  const files = panel('Files');
  await person.upload(files.getByLabelText('A made-up file'), new File(['abc'], 'letters.txt'));
  await press('Send', files);
  expect(await files.findByText('letters.txt', { selector: 'p' })).toBeTruthy();
  await press('Look inside', files);
  expect(await files.findByText('61 62 63')).toBeTruthy();
  await press('Delete', files);
  await waitFor(() => expect(files.queryByText('letters.txt', { selector: 'p' })).toBeNull());
});

test('a half-written note is there again after locking', async () => {
  await open();
  await person.type(screen.getByLabelText('New note'), 'half a sen');
  await press('Lock');
  await person.type(screen.getByLabelText('Passphrase of this device'), passphrase);
  await press('Unlock');
  const field = await screen.findByLabelText<HTMLTextAreaElement>('New note');
  await waitFor(() => expect(field.value).toBe('half a sen'));
  await press('Save');
  await screen.findByText('half a sen', { selector: 'p' });
  expect(entries.size).toBe(0);
});

test('a key changed elsewhere asks for the new one', async () => {
  const hestia = await open();
  hestia.keyChanged = true;
  await press('Look now');
  expect((await screen.findByRole('alert')).textContent).toContain('has changed the key');
  expect(screen.getByLabelText('Code from the other device')).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Notes' })).toBeNull();
});

test('an access that has ended leads back to connecting', async () => {
  const hestia = await open();
  hestia.connected = false;
  await press('Look now');
  expect(await screen.findByRole('button', { name: 'Connect' })).toBeTruthy();
  expect((await screen.findByRole('alert')).textContent).toContain('access has ended');
  expect(screen.queryByRole('region', { name: 'Notes' })).toBeNull();
});

test('a home is linked and asked, and each call to the internet goes by the route picked for it', async () => {
  const device = await server.device();
  device.homes = [{ id: 'h', name: 'Cellar', online: true, linked: false }];
  await open('unlocked', device);
  const here = panel('Home and internet');
  const chosen = () =>
    here.getAllByRole('radio').map((radio) => (radio as HTMLInputElement).checked);
  await here.findByText('online, not linked');
  expect(chosen()).toEqual([false]);
  await person.type(
    here.getByLabelText('Code from your computer at home'),
    'hestia-link:synthetic',
  );
  await press('Link', here);
  await here.findByText('Linked with Cellar, on all your devices.');
  expect(chosen()).toEqual([false, false]);
  await press('Ask Ollama', here);
  await here.findByText(/hello from https:\/\/s\.home\.invalid\/api\/tags/, { selector: 'pre' });

  await person.type(here.getByLabelText('Address on the internet'), 'https://api.example.com/v1');
  expect((here.getByRole('button', { name: 'Call' }) as HTMLButtonElement).disabled).toBe(true);
  await person.click(here.getByLabelText(/^Cellar/));
  await press('Call', here);
  await here.findByText(/allow the address on the pages at home/, { selector: 'pre' });
  device.allowed.add('h https://api.example.com');
  await press('Call', here);
  await here.findByText(/hello from https:\/\/api\.example\.com\/v1/, { selector: 'pre' });
  device.answering = (() =>
    Promise.reject(
      new TypeError('Failed to fetch', {
        cause: new HestiaError('home_offline', 'Cellar is away.'),
      }),
    )) as unknown as typeof fetch;
  await press('Call', here);
  await here.findByText('Cellar is away.');
  await person.click(here.getByLabelText(/^Hestia/));
  await press('Call', here);
  await here.findByText(/allow the address in your account in Hestia/, { selector: 'pre' });
  expect(device.calledBy).toEqual(['h', 'h']);
});
