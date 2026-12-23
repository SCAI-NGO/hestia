// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { App } from './App.tsx';
import { FakeServer } from './testing.ts';

const password = 'synthetic correct horse battery staple';
const request = {
  response_type: 'code',
  client_id: 'synthetic-client',
  redirect_uri: 'http://localhost:5174/?from=a&to=b',
  scope: 'records',
  state: 'a&b=c+d %',
  code_challenge: 'c'.repeat(43),
  code_challenge_method: 'S256',
};
const query = new URLSearchParams(request).toString();
const address = `/oauth/authorize?${query}`;
const warning =
  'http://localhost:5174 will be able to read and change everything http://localhost:5173 has stored.';
const expired = 'This request has expired. Go back to the app and connect again.';

let server: FakeServer;
let user: UserEvent;
const assign = vi.fn();
const reload = vi.fn();

beforeEach(async () => {
  server = new FakeServer();
  await server.haveAccount(password);
  server.signedIn = true;
  server.request = {
    appName: 'Notes',
    origin: 'http://localhost:5174',
    domain: 'example.notes',
    scopes: ['records'],
    otherOrigins: [],
  };
  user = userEvent.setup();
  vi.stubGlobal('fetch', server.fetch);
  // jsdom cannot leave its page, so leaving is only recorded.
  const real = window.location;
  vi.stubGlobal(
    'location',
    new Proxy({} as Location, {
      get: (_, name) =>
        name === 'assign' ? assign : name === 'reload' ? reload : Reflect.get(real, name),
    }),
  );
  assign.mockClear();
  reload.mockClear();
  history.replaceState(null, '', address);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const button = (name: string) => screen.findByRole<HTMLButtonElement>('button', { name });
/** The button, once it takes an answer. */
const allowButton = async () => {
  const allow = await button('Allow');
  await waitFor(() => expect(allow.getAttribute('aria-disabled')).toBe('false'), { timeout: 3000 });
  return allow;
};
const heading = (name: string) => screen.findByRole('heading', { name }, { timeout: 5000 });
const text = () => document.body.textContent ?? '';
const change = (changes: Partial<NonNullable<FakeServer['request']>>) => {
  if (server.request) server.request = { ...server.request, ...changes };
};

test('shows the exact origin first, then the domain and what the app may do', async () => {
  const origin = 'https://xn--ntes-5qa.a-very-long-synthetic-host-name.example:8443';
  change({ origin });
  render(<App />);
  await screen.findByText(origin);
  const parts = [
    origin,
    'example.notes',
    "Store and read its data here. This server can't read the content if the app encrypts it.",
  ];
  const places = parts.map((part) => text().indexOf(part));
  expect(places).not.toContain(-1);
  expect(places).toEqual(places.toSorted((a, b) => a - b));
  expect(places[0]).toBeLessThan(text().indexOf('Notes'));
  expect(server.asked).toBe(query);
  expect(text()).not.toContain('will be able to');
});

test("says that the name is the app's own claim", async () => {
  render(<App />);
  await button('Allow');
  expect(text()).toContain('The app calls itself "Notes". Nobody has checked this name.');
});

test('warns, before the buttons, when another address already uses the domain', async () => {
  change({ otherOrigins: ['http://localhost:5173', 'https://notes.example'] });
  render(<App />);
  const allow = await button('Allow');
  expect(text()).toContain(warning);
  expect(text()).toContain('everything https://notes.example has stored.');
  const place = screen.getByRole('heading', { name: 'Other addresses use this domain' });
  expect(place.compareDocumentPosition(allow)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

test('a name that looks like markup is shown as text', async () => {
  change({ appName: '<b>x</b>' });
  render(<App />);
  await button('Allow');
  expect(text()).toContain('The app calls itself "<b>x</b>".');
  expect(document.querySelector('b')).toBeNull();
});

test('signed out: sign in first, then back here', async () => {
  server.signedIn = false;
  render(<App />);
  await heading('Sign in');
  expect(location.pathname + location.search).toBe(`/sign-in?next=${encodeURIComponent(address)}`);
  await user.type(await screen.findByLabelText('Username'), 'chris');
  await user.type(await screen.findByLabelText('Password'), `${password}{Enter}`);
  await heading('Let this app in?');
  expect(location.pathname + location.search).toBe(address);
  expect(server.asked).toBe(query);
});

test('Decline is as easy to reach as Allow', async () => {
  render(<App />);
  const allow = await button('Allow');
  const decline = await button('Decline');
  expect(decline.parentElement).toBe(allow.parentElement);
  expect(document.activeElement).toBe(await heading('Let this app in?'));
});

test.each([
  ['Allow', true, 'http://localhost:5174/?code=synthetic'],
  ['Decline', false, 'http://localhost:5174/?error=access_denied'],
])('%s sends what was shown and follows the answer', async (name, approve, target) => {
  change({ otherOrigins: ['http://localhost:5173'] });
  render(<App />);
  await user.click(await (approve ? allowButton() : button(name)));
  await waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith(target));
  expect(server.decisions).toEqual([
    { ...request, approve, otherOrigins: ['http://localhost:5173'] },
  ]);
  // Until the browser has left, a second answer must not be possible.
  expect((await button('Allow')).disabled).toBe(true);
  expect((await button('Decline')).disabled).toBe(true);
});

// A hostile page can have someone double-click on a window in front of this one and close it with the first click. The
// second would land here, on a button they have never seen.
test('Allow takes no answer in the first moment, nor when the page has just come to the front', async () => {
  render(<App />);
  await user.click(await button('Allow'));
  expect(server.decisions).toEqual([]);

  const allow = await allowButton();
  allow.focus();
  window.dispatchEvent(new Event('focus'));
  await user.click(allow);
  expect(server.decisions).toEqual([]);
  // Whoever uses the keyboard keeps their place.
  expect(document.activeElement).toBe(allow);
  expect((await button('Decline')).disabled).toBe(false);

  await user.click(await allowButton());
  await waitFor(() => expect(assign).toHaveBeenCalledOnce());
});

test('what has changed meanwhile is shown, and the person decides again', async () => {
  render(<App />);
  const allow = await allowButton();
  change({ otherOrigins: ['http://localhost:5173'] });
  await user.click(allow);
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Something has changed since this page was opened. Read it again before you decide.',
  );
  expect(text()).toContain(warning);
  expect(document.activeElement).toBe(await heading('Let this app in?'));
  expect(server.decisions).toHaveLength(1);
  expect(assign).not.toHaveBeenCalled();

  await user.click(await allowButton());
  await waitFor(() => expect(assign).toHaveBeenCalledOnce());
  expect(server.decisions[1]?.otherOrigins).toEqual(['http://localhost:5173']);
});

test('an expired registration says what to do', async () => {
  server.request = null;
  render(<App />);
  expect((await screen.findByRole('alert')).textContent).toBe(expired);
  expect(screen.queryAllByRole('button')).toEqual([]);
  expect(screen.queryAllByRole('link')).toEqual([]);
});

test('a registration that expires while the page is open says so too', async () => {
  render(<App />);
  const allow = await allowButton();
  server.request = null;
  await user.click(allow);
  expect((await screen.findByRole('alert')).textContent).toBe(expired);
  expect(screen.queryAllByRole('button')).toEqual([]);
  expect(document.activeElement).toBe(await heading("This request can't be answered"));
});

test('a page the browser has kept is loaded anew', async () => {
  render(<App />);
  await button('Allow');
  const shown = (persisted: boolean) =>
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));
  shown(false);
  expect(reload).not.toHaveBeenCalled();
  shown(true);
  expect(reload).toHaveBeenCalledOnce();
  cleanup();
  shown(true);
  expect(reload).toHaveBeenCalledOnce();
});

test('someone signed out meanwhile signs in and comes back', async () => {
  render(<App />);
  const allow = await allowButton();
  server.signedIn = false;
  await user.click(allow);
  await heading('Sign in');
  expect(location.search).toBe(`?next=${encodeURIComponent(address)}`);
  expect(assign).not.toHaveBeenCalled();
});

test('without a connection nothing is lost', async () => {
  render(<App />);
  const allow = await allowButton();
  const title = await heading('Let this app in?');
  server.reachable = false;
  await user.click(allow);
  expect((await screen.findByRole('alert')).textContent).toBe(
    'The server cannot be reached. Try again in a moment.',
  );
  await waitFor(() => expect(document.activeElement).toBe(allow));
  server.reachable = true;
  await user.click(await allowButton());
  await waitFor(() => expect(assign).toHaveBeenCalledOnce());
  // The same page all along: a notice that comes or goes must not move the focus.
  expect(await heading('Let this app in?')).toBe(title);
});

test('a right this page cannot explain cannot be given', async () => {
  change({ scopes: ['records', 'proxy'] });
  render(<App />);
  expect((await screen.findByRole('alert')).textContent).toBe(
    'The app asks for a right this version does not offer.',
  );
  expect(screen.queryAllByRole('button')).toEqual([]);
});
