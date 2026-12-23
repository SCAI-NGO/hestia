// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { App } from './App.tsx';
import { FakeServer } from './testing.ts';

const api = 'https://api.example.com';
const mcp = 'https://mcp.example.com';
const title = 'Addresses your apps call';

let server: FakeServer;
let user: UserEvent;
beforeEach(async () => {
  server = new FakeServer();
  user = userEvent.setup();
  vi.stubGlobal('fetch', server.fetch);
  await server.haveAccount('synthetic correct horse battery staple');
  server.signedIn = true;
  server.targets = {
    apps: [
      {
        domain: 'example.notes',
        origins: ['https://notes.example'],
        any: false,
        targets: [
          { origin: api, approved: false },
          { origin: mcp, approved: true },
        ],
      },
    ],
    hasHome: false,
  };
  history.replaceState(null, '', '/');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const section = async () =>
  (await screen.findByRole('heading', { name: title }, { timeout: 5000 })).closest(
    'section',
  ) as HTMLElement;
const button = async (name: string) => within(await section()).findByRole('button', { name });
/** Past the moment in which a click could still be meant for something else. */
const settled = async (name: string) => {
  const found = await button(name);
  await vi.waitFor(() => expect(found.getAttribute('aria-disabled')).toBe('false'), 2000);
  return found;
};
const targets = () => server.targets?.apps[0]?.targets;

test('shows who asks for what, and allows it', async () => {
  render(<App />);
  expect((await section()).textContent).toContain('https://notes.example');
  await user.click(await settled(`Allow ${api}`));
  await button(`Remove ${api}`);
  expect(targets()).toContainEqual({ origin: api, approved: true });
});

test('a click right after the page appeared does not count', async () => {
  render(<App />);
  await user.click(await button(`Allow ${api}`));
  expect(targets()).toContainEqual({ origin: api, approved: false });
});

test('refuses, and takes back', async () => {
  render(<App />);
  await user.click(await button(`Refuse ${api}`));
  await vi.waitFor(() => expect(targets()).toEqual([{ origin: mcp, approved: true }]));
  await user.click(await button(`Remove ${mcp}`));
  await vi.waitFor(() => expect(targets()).toEqual([]));
  expect(document.activeElement?.textContent).toBe(title);
});

test('any public address is a switch with a warning before and a red note after', async () => {
  render(<App />);
  expect((await section()).textContent).not.toContain('Not safe');
  await user.click(await button('Allow any address for example.notes'));
  expect((await section()).textContent).toContain('send what it knows to anyone');
  await user.click(await button('Allow all'));
  await screen.findByText('Not safe:', { exact: false });
  await user.click(await button('Ask again for example.notes'));
  await vi.waitFor(() => expect(screen.queryByText('Not safe:', { exact: false })).toBeNull());
});

test('says that a home link would keep it from this server', async () => {
  render(<App />);
  const hint = 'your own computer could make these calls';
  expect((await section()).textContent).not.toContain(hint);
  cleanup();
  if (server.targets) server.targets.hasHome = true;
  render(<App />);
  expect((await section()).textContent).toContain(hint);
});

test('nothing of it without an app that uses it, and on a server without it', async () => {
  if (server.targets) server.targets.apps = [];
  render(<App />);
  await screen.findByText('No app can reach your data.');
  expect(screen.queryByText(title)).toBeNull();
  cleanup();
  server.targets = null;
  render(<App />);
  await screen.findByText('No app can reach your data.');
  expect(screen.queryByText(title)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a failure is told, and can be tried again', async () => {
  render(<App />);
  await button(`Refuse ${api}`);
  server.reachable = false;
  await user.click(await button(`Refuse ${api}`));
  expect((await screen.findByRole('alert')).textContent).toContain('cannot be reached');
  server.reachable = true;
  await user.click(await button(`Refuse ${api}`));
  await vi.waitFor(() => expect(targets()).toHaveLength(1));
});
