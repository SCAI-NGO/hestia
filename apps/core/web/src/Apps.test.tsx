// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, render, screen } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { App } from './App.tsx';
import { FakeServer } from './testing.ts';

const notes = {
  appName: 'Notes',
  origin: 'https://notes.example',
  domain: 'example.notes',
  since: Date.parse('2037-03-02T12:00:00Z') / 1000,
  connections: 2,
};
const other = { ...notes, appName: 'Other', origin: 'https://other.example', connections: 1 };

let server: FakeServer;
let user: UserEvent;
beforeEach(async () => {
  server = new FakeServer();
  user = userEvent.setup();
  vi.stubGlobal('fetch', server.fetch);
  await server.haveAccount('synthetic correct horse battery staple');
  server.signedIn = true;
  server.apps = [notes, other];
  history.replaceState(null, '', '/');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const button = (name: string) => screen.findByRole('button', { name }, { timeout: 5000 });
const items = () => screen.queryAllByRole('listitem').map(({ textContent }) => textContent);

test('shows who may reach the data, by address, and since when', async () => {
  render(<App />);
  await button('Remove https://notes.example');
  expect(items()[0]).toContain('https://notes.example');
  expect(items()[0]).toContain('Calls itself "Notes"');
  expect(items()[0]).toContain('example.notes');
  expect(items()[0]).toContain('Since 2 March 2037, in 2 browsers');
  expect(items()[1]).not.toContain('browsers');
});

test('removes an app only after saying what that does', async () => {
  render(<App />);
  await user.click(await button('Remove https://notes.example'));
  expect(items()[0]).toContain('What it has stored here stays.');
  await user.click(await button('Keep'));
  expect(server.apps).toEqual([notes, other]);

  await user.click(await button('Remove https://notes.example'));
  await user.click(await button('Remove'));
  await vi.waitFor(() => expect(items()).toHaveLength(1));
  expect(server.apps).toEqual([other]);
  expect(document.activeElement?.textContent).toBe('Connected apps');

  await user.click(await button('Remove https://other.example'));
  await user.click(await button('Remove'));
  await screen.findByText('No app can reach your data.');
});

test('a failure leaves everything as it was, to try again', async () => {
  render(<App />);
  await user.click(await button('Remove https://notes.example'));
  server.reachable = false;
  await user.click(await button('Remove'));
  expect((await screen.findByRole('alert')).textContent).toContain('cannot be reached');
  expect(items()).toHaveLength(2);
  server.reachable = true;
  await user.click(await button('Remove'));
  await vi.waitFor(() => expect(items()).toHaveLength(1));
});

test('an answer that breaks off counts as no answer', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const broken = new ReadableStream({ start: (c) => c.error(new TypeError('broken off')) });
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) =>
    path === '/auth/apps' ? new Response(broken) : server.fetch(path, init),
  );
  render(<App />);
  expect((await screen.findByRole('alert')).textContent).toContain('cannot be reached');
  expect(logged).not.toHaveBeenCalled();
  logged.mockRestore();
});

test('whoever is signed out by now lands on the sign-in page', async () => {
  render(<App />);
  await user.click(await button('Remove https://notes.example'));
  server.signedIn = false;
  await user.click(await button('Remove'));
  await screen.findByRole('heading', { name: 'Sign in' });
});
