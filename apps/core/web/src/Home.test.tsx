// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { App } from './App.tsx';
import { FakeServer } from './testing.ts';

const password = 'synthetic correct horse battery staple';
const newPassword = 'another synthetic password';
const wait = { timeout: 10_000 };
const notes = { domain: 'example.notes', names: ['Notes'], bytes: 2_500_000 };
const other = { domain: 'example.other', names: [], bytes: 500_000 };

let server: FakeServer;
let user: UserEvent;
beforeEach(async () => {
  server = new FakeServer();
  user = userEvent.setup();
  vi.stubGlobal('fetch', server.fetch);
  await server.haveAccount(password);
  server.signedIn = true;
  server.storage = { limit: null, apps: [notes, other] };
  history.replaceState(null, '', '/');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const button = (name: string) => screen.findByRole('button', { name }, wait);
const text = () => document.body.textContent ?? '';

describe('what is stored', () => {
  test('stands there app by app', async () => {
    render(<App />);
    await button('Delete what is stored under example.notes');
    expect(text()).toContain('Altogether 3 MB, encrypted.');
    expect(text()).toContain('Notesexample.notes2.5 MB');
    expect(text()).not.toContain('room left');
  });

  test.each([
    [10, 'Altogether 3 MB of 10 MB', undefined],
    [3.7, '', 'Your space is filling up.'],
    [3.1, '', 'There is hardly any room left for you.'],
    [2, '', 'There is no room left for you.'],
  ])('warns before there is no more room (%d MB)', async (limit, sum, warning) => {
    server.storage = { limit: limit * 1e6, apps: [notes, other] };
    render(<App />);
    await screen.findByText(/Altogether/, {}, wait);
    expect(text()).toContain(sum);
    if (warning) expect(text()).toContain(warning);
    else expect(text()).not.toContain('room left');
  });

  test('is deleted only after a word about it, and with the password', async () => {
    server.apps = [
      {
        appName: 'Notes',
        origin: 'https://notes.example',
        domain: notes.domain,
        since: 0,
        connections: 1,
      },
    ];
    render(<App />);
    await user.click(await button('Delete what is stored under example.notes'));
    expect(text()).toContain('is deleted here, for good');
    expect(document.activeElement).toBe(screen.getByLabelText('Your own password'));
    await user.keyboard('wrong but long enough');
    await user.click(await button('Delete all'));
    await screen.findByText('This is not your password.', {}, wait);
    expect(server.storage?.apps).toHaveLength(2);

    await user.clear(screen.getByLabelText('Your own password'));
    await user.type(screen.getByLabelText('Your own password'), password);
    await user.click(await button('Delete all'));
    await screen.findByText('What was stored under example.notes is deleted.', {}, wait);
    expect(server.storage?.apps).toEqual([other]);
    // It lost its access, too, and the list above says so.
    await screen.findByText('No app can reach your data.', {}, wait);
  });

  test('can only be looked at by someone who was removed', async () => {
    server.more = { deletedFrom: 0 };
    render(<App />);
    await screen.findByText(/Altogether/, {}, wait);
    expect(screen.queryByRole('button', { name: /Delete/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change the password…' })).toBeNull();
  });
});

describe('the password', () => {
  const fill = async (old: string, first = newPassword, second = first) => {
    for (const [label, value] of [
      ['Present password', old],
      ['Password', first],
      ['Password again', second],
    ] as const) {
      const field = screen.getByLabelText(label);
      await user.clear(field);
      await user.type(field, value);
    }
    await user.click(await button('Save'));
  };

  test('can be changed by whoever knows the old one', async () => {
    render(<App />);
    await user.click(await button('Change the password…'));
    await fill('wrong but long enough');
    await screen.findByText('This is not your password.', {}, wait);
    expect(document.activeElement).toBe(screen.getByLabelText('Present password'));
    await fill(password, 'short');
    await screen.findByText('The password needs at least 12 characters.', {}, wait);
    await fill(password, newPassword, `${newPassword}!`);
    await screen.findByText('The two passwords are different.', {}, wait);
    const before = server.account?.record;
    await fill(password);
    await screen.findByText('The password is changed.', {}, wait);
    expect(server.account?.record).not.toBe(before);
  });
});

describe('the server', () => {
  const state = { version: '1.2.3', freeBytes: 5e10, reserveBytes: 2.5e8, lastBackup: null };

  test('shows an admin its disk and its last backup', async () => {
    server.server = state;
    render(<App />);
    const section = (await screen.findByRole('heading', { name: 'This server' }, wait))
      .parentElement as HTMLElement;
    within(section).getByText('Hestia 1.2.3');
    within(section).getByText('50 GB free on its disk.');
    within(section).getByText('There has been no backup yet.');
    within(section).getByText(/Make a backup regularly/);
    expect(section.textContent).not.toContain('full');
  });

  test('says when the disk is full, and leaves a fresh backup in peace', async () => {
    server.server = { ...state, freeBytes: 1e8, lastBackup: Math.floor(Date.now() / 1000) };
    render(<App />);
    await screen.findByText(/The disk is as good as full/, {}, wait);
    expect(text()).toContain('Last backup:');
    expect(text()).not.toContain('Make a backup');
  });

  test('is not there for others', async () => {
    render(<App />);
    await screen.findByText(/Altogether/, {}, wait);
    expect(screen.queryByRole('heading', { name: 'This server' })).toBeNull();
  });
});
