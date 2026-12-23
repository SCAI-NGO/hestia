// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, render, screen } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { App } from './App.tsx';
import { FakeServer } from './testing.ts';

const password = 'synthetic correct horse battery staple';
const wait = { timeout: 10_000 };

let server: FakeServer;
let user: UserEvent;
beforeEach(async () => {
  server = new FakeServer();
  user = userEvent.setup();
  vi.stubGlobal('fetch', server.fetch);
  await server.haveAccount(password);
  server.invitation = { renews: false };
  history.replaceState(null, '', `/join#${server.secret}`);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const title = (name: string) => screen.findByRole('heading', { level: 1, name }, wait);
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const fill = async (username: string | null, first = password, second = first) => {
  if (username !== null) await user.type(field('Username'), username);
  await user.type(field('Password'), first);
  await user.type(field('Password again'), second);
};

test('a link makes an account, signs in and leaves no trace in the address', async () => {
  server.more = { appUrl: 'https://app.example/?hestia=x' };
  render(<App />);
  await title('Create your account');
  expect(document.body.textContent).toContain('You were invited to Synthetic Brand.');
  await fill('robin');
  await user.click(screen.getByRole('button', { name: 'Create account' }));
  await title('You are signed in');
  expect(server.account?.username).toBe('robin');
  expect(location.pathname + location.hash).toBe('/');
  const app = screen.getByRole('link', { name: 'Open app.example' });
  expect(app.getAttribute('href')).toBe('https://app.example/?hestia=x');
});

test('the secret stays in the address until then, so that a reload finds it', async () => {
  render(<App />);
  await title('Create your account');
  expect(location.hash).toBe(`#${server.secret}`);
});

test('a suggested username can be changed', async () => {
  server.invitation = { renews: false, username: 'robin' };
  render(<App />);
  await title('Create your account');
  expect(field('Username').value).toBe('robin');
  await user.clear(field('Username'));
  await fill('taken');
  await user.click(screen.getByRole('button', { name: 'Create account' }));
  await screen.findByText(/Choose another/, {}, wait);
  expect(document.activeElement).toBe(field('Username'));
});

test('a password that is too short or mistyped is not sent', async () => {
  render(<App />);
  await title('Create your account');
  await fill('robin', 'short');
  await user.click(screen.getByRole('button', { name: 'Create account' }));
  await screen.findByText(/at least 12 characters\./, { selector: '[role=alert]' });
  expect(server.sent).toEqual(['/auth/join/look']);
});

test('a link for an account there is sets a new password and says what else it does', async () => {
  server.invitation = { renews: true, username: 'chris' };
  render(<App />);
  await title('Set a new password');
  expect(document.body.textContent).toContain('It signs you out everywhere else');
  expect(field('Username').readOnly).toBe(true);
  await fill(null, 'another synthetic password');
  await user.click(screen.getByRole('button', { name: 'Set the password' }));
  await title('You are signed in');
});

test('whoever is signed in here is told that they will not be', async () => {
  server.signedIn = true;
  render(<App />);
  await title('Create your account');
  expect(screen.getByRole('alert').textContent).toContain('signed in as chris');
});

test('a used link and half a link say what to do', async () => {
  server.invitation = null;
  render(<App />);
  await title('This link does not work');
  expect(screen.getByRole('alert').textContent).toContain('Ask for a new one');
  expect(screen.getByRole('link').getAttribute('href')).toBe('/');
});

test('another link in the same tab is looked at anew', async () => {
  history.replaceState(null, '', '/join#half');
  render(<App />);
  await title('This link does not work');
  location.hash = server.secret;
  await title('Create your account');
});
