// SPDX-License-Identifier: AGPL-3.0-only
import { client } from '@serenity-kit/opaque';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { App } from './App.tsx';
import { FakeServer } from './testing.ts';

const password = 'synthetic correct horse battery staple';
let server: FakeServer;
let user: UserEvent;

beforeEach(() => {
  server = new FakeServer();
  user = userEvent.setup();
  vi.stubGlobal('fetch', server.fetch);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open(address: string) {
  history.replaceState(null, '', address);
  render(<App />);
}
const here = () => location.pathname + location.search;
const field = (label: string) => screen.findByLabelText<HTMLInputElement>(label);
const heading = (name: string) => screen.findByRole('heading', { name }, { timeout: 5000 });
const alert = async () => (await screen.findByRole('alert', {}, { timeout: 5000 })).textContent;

/** An account made without the pages. */
async function haveAccount(username = 'chris') {
  const { registrationRequest, clientRegistrationState } = client.startRegistration({ password });
  const post = async (path: string, body: object) =>
    server.fetch(path, { method: 'POST', body: JSON.stringify(body) });
  const { setupToken } = server;
  const started = await post('/auth/setup/start', { setupToken, username, registrationRequest });
  const { registrationResponse } = (await started.json()) as { registrationResponse: string };
  const { registrationRecord } = client.finishRegistration({
    password,
    clientRegistrationState,
    registrationResponse,
  });
  await post('/auth/setup/finish', { flowId: 'flow', registrationRecord });
  server.signedIn = false;
  server.sent.length = 0;
}

async function fillSetup(typed: { token?: string; first?: string; again?: string } = {}) {
  const { token = server.setupToken, first = password, again = first } = typed;
  await user.type(await field('Setup token'), token);
  await user.type(await field('Username'), 'chris');
  await user.type(await field('Password'), first);
  await user.type(await field('Password again'), `${again}{Enter}`);
}

async function fillSignIn(withPassword = password) {
  await user.type(await field('Username'), 'chris');
  await user.type(await field('Password'), `${withPassword}{Enter}`);
}

test('a new server asks for the setup token, a username and a password twice', async () => {
  open('/');
  expect((await field('Setup token')).autocomplete).toBe('off');
  expect((await field('Username')).autocomplete).toBe('username');
  for (const label of ['Password', 'Password again']) {
    expect((await field(label)).type).toBe('password');
    expect((await field(label)).autocomplete).toBe('new-password');
  }
  expect(here()).toBe('/setup');
  screen.getByText(
    "This password signs you in. It does not unlock your apps' data: each app keeps its own key.",
  );

  await fillSetup();
  await heading('You are signed in');
  screen.getByText('chris');
  expect(server.account?.username).toBe('chris');
  expect(here()).toBe('/');
});

test('two different passwords are pointed out before anything is sent', async () => {
  open('/setup');
  await fillSetup({ again: `${password}!` });
  expect(await alert()).toBe('The two passwords are different.');
  expect(document.activeElement).toBe(await field('Password again'));
  expect(server.sent).toEqual([]);
});

test('a password under 12 characters is refused with a reason', async () => {
  open('/setup');
  await fillSetup({ first: 'elevenchars' });
  expect(await alert()).toBe('The password needs at least 12 characters.');
  expect(document.activeElement).toBe(await field('Password'));
  expect(server.sent).toEqual([]);
});

test('a wrong setup token is said at its field, and the rest stays', async () => {
  open('/setup');
  await fillSetup({ token: 'wrong' });
  expect(await alert()).toBe('This is not the current setup token.');
  expect(document.activeElement).toBe(await field('Setup token'));
  expect((await field('Setup token')).getAttribute('aria-invalid')).toBe('true');
  expect((await field('Password')).value).toBe(password);
});

test('someone who finds the server claimed meanwhile gets a way to sign in', async () => {
  open('/setup');
  await field('Setup token');
  await haveAccount();
  await fillSetup();
  expect(await alert()).toContain('This server has its account.');
  expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/sign-in');
});

test('the right password signs in', async () => {
  await haveAccount();
  open('/');
  expect((await field('Username')).autocomplete).toBe('username');
  expect((await field('Password')).autocomplete).toBe('current-password');
  expect(here()).toBe('/sign-in');
  await fillSignIn();
  await heading('You are signed in');
  expect(here()).toBe('/');
});

test('a wrong password says "Username or password is wrong." and keeps the username', async () => {
  await haveAccount();
  open('/sign-in');
  await fillSignIn('synthetic wrong password');
  expect(await alert()).toBe('Username or password is wrong.');
  expect((await field('Username')).value).toBe('chris');
  expect(document.activeElement).toBe(await field('Password'));
  expect(server.signedIn).toBe(false);
});

test('without a connection the form says so, and works again afterwards', async () => {
  await haveAccount();
  open('/sign-in');
  await field('Username');
  server.reachable = false;
  await fillSignIn();
  expect(await alert()).toBe('The server cannot be reached. Try again in a moment.');
  const button = screen.getByRole('button', { name: 'Sign in' });
  expect(document.activeElement).toBe(button);
  server.reachable = true;
  await user.click(button);
  await heading('You are signed in');
});

test('a page that opens without a connection can be tried again', async () => {
  server.reachable = false;
  open('/');
  expect(await alert()).toBe('The server cannot be reached. Try again in a moment.');
  server.reachable = true;
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  await field('Setup token');
});

test('the name on the page comes from the server', async () => {
  open('/setup');
  await screen.findByText('Synthetic Brand');
  expect(document.title).toBe('Create your account · Synthetic Brand');
  expect(document.body.textContent).not.toContain('Hestia');
});

test('signing out leads to signing in', async () => {
  await haveAccount();
  server.signedIn = true;
  open('/setup');
  await heading('You are signed in');
  expect(here()).toBe('/');
  await user.click(screen.getByRole('button', { name: 'Sign out' }));
  await heading('Sign in');
  expect(here()).toBe('/sign-in');
  expect(server.signedIn).toBe(false);
});

test('next leads only to our own approval page', async () => {
  await haveAccount();
  server.signedIn = true;
  const approval = '/oauth/authorize?client_id=synthetic&state=a%26b';
  const cases = {
    [approval]: approval,
    'https://evil.example': '/',
    '//evil.example': '/',
    '/other': '/',
    '/oauth/authorize/../../other?': '/',
    'https://evil.example/oauth/authorize?': '/',
  };
  for (const [next, target] of Object.entries(cases)) {
    open(`/sign-in?next=${encodeURIComponent(next)}`);
    await heading('You are signed in');
    expect(here()).toBe(target);
    cleanup();
  }
});

test('the approval page comes back after signing in', async () => {
  await haveAccount();
  const approval = '/oauth/authorize?client_id=synthetic&state=a%26b';
  open(approval);
  await heading('Sign in');
  expect(here()).toBe(`/sign-in?next=${encodeURIComponent(approval)}`);
  await fillSignIn();
  await heading('You are signed in');
  expect(here()).toBe(approval);
});
