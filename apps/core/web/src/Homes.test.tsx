// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, render, screen } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { App } from './App.tsx';
import { FakeServer } from './testing.ts';

const diimitra = { id: 'one', name: 'diimitra', online: true, enrolled: true };
const attic = { id: 'two', name: 'attic', online: false, enrolled: true };

let server: FakeServer;
let user: UserEvent;
beforeEach(async () => {
  server = new FakeServer();
  user = userEvent.setup();
  vi.stubGlobal('fetch', server.fetch);
  await server.haveAccount('synthetic correct horse battery staple');
  server.signedIn = true;
  server.homes = [diimitra, attic];
  history.replaceState(null, '', '/');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const button = (name: string) => screen.findByRole('button', { name }, { timeout: 5000 });
const items = () => screen.queryAllByRole('listitem').map(({ textContent }) => textContent);

test('shows which computers are there', async () => {
  render(<App />);
  await button('Remove diimitra');
  expect(items()[0]).toContain('Online');
  expect(items()[1]).toContain('Offline');
});

test('adds one by a code that is shown once', async () => {
  render(<App />);
  await user.click(await button('Add a home link'));
  await user.type(screen.getByLabelText('Name of the computer'), 'cellar');
  await user.click(await button('Make a code'));
  await screen.findByText('hestia-home:1.synthetic');
  expect(items()[2]).toContain('Waiting for its code');

  await user.click(await button('Copy'));
  await button('Copied');
  expect(await navigator.clipboard.readText()).toBe('hestia-home:1.synthetic');
  await user.click(await button('Done'));
  expect(screen.queryByText('hestia-home:1.synthetic')).toBeNull();
});

test('removes one only after saying what that does', async () => {
  render(<App />);
  await user.click(await button('Remove diimitra'));
  expect(items()[0]).toContain('Nothing is deleted on it.');
  await user.click(await button('Keep'));
  await user.click(await button('Remove diimitra'));
  await user.click(await button('Remove'));
  await vi.waitFor(() => expect(items()).toHaveLength(1));
  expect(server.homes).toEqual([attic]);
  expect(document.activeElement?.textContent).toBe('Home links');
});

test('a failure leaves everything as it was, to try again', async () => {
  render(<App />);
  await user.click(await button('Remove diimitra'));
  server.reachable = false;
  await user.click(await button('Remove'));
  expect((await screen.findByRole('alert')).textContent).toContain('cannot be reached');
  expect(items()).toHaveLength(2);
});

test('a server without home links does not mention them', async () => {
  server.homes = null;
  render(<App />);
  await screen.findByText('No app can reach your data.');
  await vi.waitFor(() => expect(screen.queryByText('Home links')).toBeNull());
});
