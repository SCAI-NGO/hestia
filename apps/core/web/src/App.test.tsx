// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, render, screen } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { App } from './App.tsx';
import { FakeServer } from './testing.ts';

const password = 'synthetic correct horse battery staple';
const synthetic = {
  appName: 'Notes',
  origin: 'http://localhost:5173',
  domain: 'example.notes',
  scopes: ['records' as const],
  otherOrigins: [],
};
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

/**
 * Draws `page` as a browser does, not all at once as `render` would, and returns what has the focus at the very moment
 * when `selector` first finds something: whatever comes later could take the focus from a field already tapped.
 */
async function focusAtFirst(page: ReactNode, selector: string): Promise<Element | null> {
  const box = document.body.appendChild(document.createElement('div'));
  const root = createRoot(box);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false);
  try {
    return await new Promise((resolve) => {
      new MutationObserver((_, observer) => {
        if (!box.querySelector(selector)) return;
        observer.disconnect();
        resolve(document.activeElement);
      }).observe(box, { childList: true, subtree: true });
      root.render(page);
    });
  } finally {
    root.unmount();
    box.remove();
    vi.unstubAllGlobals();
  }
}

test('a page takes the focus together with its appearing, not after it', async () => {
  history.replaceState(null, '', '/setup');
  expect((await focusAtFirst(<App />, 'input'))?.textContent).toBe('Create your account');
});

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
  expect(await alert()).toBe(
    'This is not the current setup token. The server prints it when it starts.',
  );
  expect(document.activeElement).toBe(await field('Setup token'));
  expect((await field('Setup token')).getAttribute('aria-invalid')).toBe('true');
  expect((await field('Password')).value).toBe(password);
});

test('someone who finds the server claimed meanwhile gets a way to sign in', async () => {
  open('/setup');
  await field('Setup token');
  await server.haveAccount(password);
  await fillSetup();
  expect(await alert()).toContain('This server already has its account.');
  expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/sign-in');
});

test('the right password signs in', async () => {
  await server.haveAccount(password);
  open('/');
  expect((await field('Username')).autocomplete).toBe('username');
  expect((await field('Password')).autocomplete).toBe('current-password');
  expect(here()).toBe('/sign-in');
  await fillSignIn();
  await heading('You are signed in');
  expect(here()).toBe('/');
});

test('a wrong password says "Username or password is wrong." and keeps the username', async () => {
  await server.haveAccount(password);
  open('/sign-in');
  await fillSignIn('synthetic wrong password');
  expect(await alert()).toBe('Username or password is wrong.');
  expect((await field('Username')).value).toBe('chris');
  expect(document.activeElement).toBe(await field('Password'));
  expect(server.signedIn).toBe(false);
});

test('without a connection the form says so, and works again afterwards', async () => {
  await server.haveAccount(password);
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
  await server.haveAccount(password);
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
  await server.haveAccount(password);
  server.signedIn = true;
  const approval = '/oauth/authorize?client_id=synthetic&state=a%26b';
  server.request = synthetic;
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
    await heading(target === '/' ? 'You are signed in' : 'Let this app in?');
    expect(here()).toBe(target);
    cleanup();
  }
});

test('the addresses of the forms lead to the one that fits', async () => {
  open('/sign-in');
  await heading('Create your account');
  expect(here()).toBe('/setup');
  cleanup();
  await server.haveAccount(password);
  open('/setup');
  await heading('Sign in');
  expect(here()).toBe('/sign-in');
});

test('the approval page comes back after creating the account', async () => {
  const approval = '/oauth/authorize?client_id=synthetic&state=a%26b';
  server.request = synthetic;
  open(approval);
  await heading('Create your account');
  expect(here()).toBe(`/setup?next=${encodeURIComponent(approval)}`);
  await fillSetup();
  await heading('Let this app in?');
  expect(here()).toBe(approval);
});

// An "é" is one character on some systems and two, "e" and an accent, on others.
const composed = 'synthetic caf\u00e9 cr\u00e8me';
const decomposed = composed.normalize('NFD');
const otherSpaces = decomposed.replaceAll(' ', '\u00a0');

test('a password with accents works from every system', async () => {
  open('/setup');
  await fillSetup({ first: decomposed, again: composed });
  await heading('You are signed in');
  for (const typed of [composed, decomposed, otherSpaces]) {
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    await fillSignIn(typed);
    await heading('You are signed in');
  }
});

test('an accent does not count as a character of its own', async () => {
  open('/setup');
  await fillSetup({ first: 'e\u0301'.repeat(11) });
  expect(await alert()).toBe('The password needs at least 12 characters.');
  expect(server.sent).toEqual([]);
});

test('a browser that refuses cookies is told why it is not signed in', async () => {
  await server.haveAccount(password);
  server.keepsCookies = false;
  open('/sign-in');
  await fillSignIn();
  expect(await alert()).toBe(
    'Your password is right, but your browser does not keep you signed in. This site needs cookies: allow them and sign in again.',
  );
});

test('refused cookies are explained after creating the account too', async () => {
  server.keepsCookies = false;
  open('/setup');
  await fillSetup();
  await heading('Sign in');
  expect(await alert()).toBe(
    'Your account is there, but your browser does not keep you signed in. This site needs cookies: allow them and sign in.',
  );
  server.keepsCookies = true;
  await fillSignIn();
  await heading('You are signed in');
});

test('signing out after the setup says nothing about cookies', async () => {
  open('/setup');
  await fillSetup();
  await user.click(await screen.findByRole('button', { name: 'Sign out' }, { timeout: 5000 }));
  await heading('Sign in');
  expect(screen.queryByRole('alert')).toBeNull();
});

test('an unexpected error goes to the console', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async () => Response.json({ synthetic: 'nonsense' }));
  open('/');
  expect(await alert()).toContain('Something went wrong.');
  expect(log).toHaveBeenCalledOnce();
  log.mockRestore();
});
