// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import {
  type Overview,
  passHeader,
  type SecurityNote,
  type State,
} from 'hestia-sidecar/src/wire.ts';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { App } from './App.tsx';

const code = `hestia-link:1.${'a'.repeat(86)}`;
const models = { id: 'm', name: 'Models', address: 'http://nas:11434', classes: ['llm::ollama'] };
const tools = { id: 't', name: 'Tools', address: 'http://nas:3000/mcp', classes: ['mcp::http'] };
const red: SecurityNote = {
  id: 'plain_http',
  degree: 'red',
  what: 'Anybody can read along.',
  why: 'It is not encrypted.',
  steps: ['Remove the setting.', 'Restart.'],
};
const amber: SecurityNote = {
  ...red,
  id: 'keys_readable',
  degree: 'amber',
  what: 'Keys lie open.',
};

/** Answers what it was told to, and remembers what was asked. */
let state: State;
let overview: Overview;
let asked: [string, unknown][];
let answers: Record<string, () => Response>;
/** What came along with each request to show who is asking. */
let passes: (string | null)[];
let user: UserEvent;

beforeEach(() => {
  state = { needsSetup: false, signedIn: true, locked: false };
  overview = {
    home: { name: 'diimitra', server: 'https://h.example' },
    line: 'online',
    services: [models, tools],
    servicesAreFixed: false,
    links: [],
    notes: [],
    asksAfterRestart: false,
    fingerprint: 'AA:BB',
    inContainer: false,
  };
  asked = [];
  passes = [];
  answers = {};
  localStorage.clear();
  user = userEvent.setup();
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    passes.push(new Headers(init?.headers).get(passHeader));
    if (init?.method === 'POST') asked.push([path, JSON.parse(String(init.body))]);
    if (path === '/api/state') return Response.json(state);
    if (path === '/api/overview') return Response.json(overview);
    return answers[path]?.() ?? new Response(null, { status: 204 });
  });
  vi.stubGlobal('scrollTo', () => {});
  history.replaceState(null, '', '/');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const refuse = (code: string, message: string) => () =>
  Response.json({ error: { code, message } }, { status: 403 });
const button = (name: string) => screen.findByRole('button', { name });
const type = async (label: string, text: string) =>
  user.type(await screen.findByLabelText(label), text);
const headings = () => screen.getAllByRole('heading').map(({ textContent }) => textContent);

test('the first start asks for the code and a password, twice', async () => {
  state = { needsSetup: true, signedIn: false, locked: false };
  render(<App />);
  await type('Setup code', 'ABCD');
  await type('Password', 'synthetic correct horse');
  await type('Password again', 'synthetic');
  await user.click(await button('Set up'));
  expect((await screen.findByRole('alert')).textContent).toContain('not the same');
  expect(asked).toEqual([]);

  await user.clear(screen.getByLabelText('Password again'));
  await type('Password again', 'synthetic correct horse');
  answers['/api/setup'] = refuse('setup_code_wrong', 'This is not the current setup code.');
  await user.click(await button('Set up'));
  await screen.findByText('This is not the current setup code.');
  expect(document.activeElement).toBe(screen.getByLabelText('Setup code'));

  answers['/api/setup'] = () => {
    state = { needsSetup: false, signedIn: true, locked: false };
    return Response.json({ pass: 'synthetic-pass' });
  };
  await user.click(await button('Set up'));
  await screen.findByRole('heading', { name: 'diimitra' });
  expect(asked.at(-1)).toEqual([
    '/api/setup',
    { code: 'ABCD', password: 'synthetic correct horse' },
  ]);
});

test('signing in says why it is needed after a restart', async () => {
  state = { needsSetup: false, signedIn: false, locked: true };
  render(<App />);
  await screen.findByText(/has started again and needs your password/);
  answers['/api/sign-in'] = refuse('password_wrong', 'This is not the password.');
  await type('Password', 'wrong');
  await user.click(await button('Sign in'));
  await screen.findByText('This is not the password.');
});

test('connects with Hestia before anything else', async () => {
  overview = { ...overview, home: null, line: 'none', services: [] };
  render(<App />);
  await screen.findByText('Connect with Hestia first.');
  expect(screen.queryByRole('button', { name: 'Link an app' })).toBeNull();
  await type('Code from Hestia', 'hestia-home:1.x');
  await user.click(await button('Connect'));
  expect(asked).toEqual([['/api/home', { code: 'hestia-home:1.x' }]]);
});

test('what signing in gave comes along with every request, until signing out', async () => {
  state = { needsSetup: false, signedIn: false, locked: false };
  render(<App />);
  answers['/api/sign-in'] = () => {
    state = { ...state, signedIn: true };
    return Response.json({ pass: 'synthetic-pass' });
  };
  await type('Password', 'synthetic correct horse');
  await user.click(await button('Sign in'));
  await screen.findByRole('heading', { name: 'diimitra' });
  expect(passes.at(-1)).toBe('synthetic-pass');
  expect(passes[0]).toBeNull();
  await user.click(await button('Sign out'));
  await vi.waitFor(() => expect(passes.at(-1)).toBeNull());
});

test('a question of another app needs a moment before anything can be allowed', async () => {
  const first = { id: 'a', name: 'First', services: [], any: false, targets: [] };
  const second = { ...first, id: 'b', name: 'Second' };
  const waits = (origin: string) => [{ origin, approved: false }];
  overview = {
    ...overview,
    links: [first, { ...second, targets: waits('https://good.example') }],
  };
  render(<App />);
  const allow = await button('Allow https://good.example');
  await vi.waitFor(() => expect(allow.getAttribute('aria-disabled')).toBe('false'), 2000);
  // It appears above, and moves the button that somebody is about to press.
  overview = {
    ...overview,
    links: [{ ...first, targets: waits('https://evil.example') }, ...overview.links.slice(1)],
  };
  await user.click(await button('Change what Second may use'));
  await user.click(await button('Save'));
  await button('Allow https://evil.example');
  expect(allow.getAttribute('aria-disabled')).toBe('true');
});

test('an app asks for an address, and it is allowed, taken back, or everything is', async () => {
  const [api, mcp] = ['https://api.example.com', 'https://mcp.example.com'];
  const app = { id: 'l', name: 'Notes', services: [], any: false };
  const targets = [
    { origin: api, approved: false },
    { origin: mcp, approved: true },
  ];
  overview = { ...overview, links: [{ ...app, targets }] };
  render(<App />);
  await screen.findByText(/the app asks for an address/);
  const allow = await button(`Allow ${api}`);
  // Too soon to be meant for this.
  await user.click(allow);
  expect(asked).toEqual([]);
  await vi.waitFor(() => expect(allow.getAttribute('aria-disabled')).toBe('false'), 2000);
  await user.click(allow);
  await user.click(await button(`Remove ${mcp}`));
  await user.click(await button('Allow any address for Notes'));
  expect(asked).toHaveLength(2);
  answers['/api/links/targets/approve'] = () => {
    overview = { ...overview, links: [{ ...app, any: true, targets: [] }] };
    return new Response(null, { status: 204 });
  };
  await user.click(await button('Allow all'));
  await user.click(await button('Ask again for Notes'));
  expect(asked).toEqual([
    ['/api/links/targets/approve', { id: 'l', origin: api }],
    ['/api/links/targets/end', { id: 'l', origin: mcp }],
    ['/api/links/targets/approve', { id: 'l', origin: '*' }],
    ['/api/links/targets/end', { id: 'l', origin: '*' }],
  ]);
});

test('adds a service with its key', async () => {
  render(<App />);
  await user.click(await button('Add a service'));
  await user.selectOptions(screen.getByLabelText('Kind'), 'OpenAI-compatible, such as vLLM');
  await type('Name', 'vLLM');
  await type('Address', 'http://nas:8000');
  await user.click(await button('The service needs a key'));
  await type('Key', 'Bearer synthetic');
  await user.click(await button('Save'));
  const header = { name: 'Authorization', value: 'Bearer synthetic' };
  const sent = { name: 'vLLM', address: 'http://nas:8000', classes: ['llm::openai'], header };
  await vi.waitFor(() => expect(asked).toEqual([['/api/services', sent]]));
  await button('Add a service');
});

test('changes a service without asking for its key again', async () => {
  overview.services = [{ ...models, header: 'X-Key' }];
  render(<App />);
  await user.click(await button('Change Models'));
  await type('Name', '!');
  await user.click(await button('Save'));
  const sent = { ...models, name: 'Models!', header: { name: 'X-Key' } };
  await vi.waitFor(() => expect(asked).toEqual([['/api/services', sent]]));
});

test('tests a service and says what it found', async () => {
  answers['/api/services/test'] = () => Response.json({ works: false, says: 'Nothing answers.' });
  render(<App />);
  await user.click(await button('Test Models'));
  await screen.findByText('Nothing answers.');
  expect(asked).toEqual([['/api/services/test', { id: 'm' }]]);
});

test('services of a configuration file are only shown', async () => {
  overview.servicesAreFixed = true;
  render(<App />);
  await button('Test Models');
  for (const name of ['Change Models', 'Remove Models', 'Add a service']) {
    expect(screen.queryByRole('button', { name })).toBeNull();
  }
});

test('links an app: chosen services, a warning, and the code once', async () => {
  answers['/api/links'] = () => Response.json({ code });
  render(<App />);
  await user.click(await button('Link an app'));
  await type('Name of the app', 'Notes');
  screen.getByText(/can do everything these services offer/);
  for (const box of screen.getAllByRole('checkbox')) {
    expect((box as HTMLInputElement).checked).toBe(false);
  }
  await user.click(screen.getByLabelText('Tools'));
  await user.click(await button('Make a code'));
  await screen.findByText(code);
  expect(asked).toEqual([['/api/links', { name: 'Notes', services: ['t'] }]]);
  screen.getByRole('img', { name: 'QR code of the text below' });
  expect(document.activeElement?.textContent).toBe('Scan this with the app');
  await user.click(await button('Copy'));
  await button('Copied');
  expect(await navigator.clipboard.readText()).toBe(code);
  await user.click(await button('Done'));
  expect(screen.queryByText(code)).toBeNull();
});

test('shows the linked apps, changes them, and removes one after asking', async () => {
  const usage = { last: Date.UTC(2026, 11, 23, 12), bytes: 1_234_567, connections: 0 };
  overview.links = [
    { id: 'a', name: 'Notes', services: ['m'], usage, any: false, targets: [] },
    { id: 'b', name: 'Other', services: [], any: false, targets: [] },
  ];
  render(<App />);
  await button('Remove Notes');
  const [first, second] = within(screen.getByRole('region', { name: 'Apps' })).getAllByRole(
    'listitem',
  );
  expect(first?.textContent).toMatch(/May use Models.*23 Dec 2026.*1\.2 MB/);
  expect(second?.textContent).toMatch(/May use no service.*Not used/);

  await user.click(await button('Change what Notes may use'));
  await user.click(screen.getByLabelText('Tools'));
  await user.click(await button('Save'));
  expect(asked).toEqual([['/api/links/services', { id: 'a', services: ['m', 't'] }]]);

  await user.click(await button('Remove Notes'));
  await user.click(await button('Keep'));
  expect(asked).toHaveLength(1);
  await user.click(await button('Remove Notes'));
  answers['/api/links/end'] = () => {
    overview.links = [];
    return new Response(null, { status: 204 });
  };
  await user.click(await button('Remove'));
  await screen.findByText('No app can reach this computer.');
  expect(document.activeElement?.textContent).toBe('Apps');
});

test('a red note shows on every page, with words for screen readers', async () => {
  overview.notes = [red, amber];
  render(<App />);
  await user.click(await screen.findByRole('link', { name: /not safe\. ?Security/ }));
  expect(location.pathname).toBe('/security');
  screen.getByRole('link', { name: /not safe\. ?Overview/ });
  expect(headings()).toContain('Not safe: Anybody can read along.');
  expect(headings()).toContain('Could be stricter: Keys lie open.');
  expect(screen.getAllByText('It is not encrypted.')).toHaveLength(2);
  screen.getAllByText('Remove the setting.');
});

test('an amber note shows on the security page only', async () => {
  overview.notes = [amber];
  render(<App />);
  await user.click(await screen.findByRole('link', { name: 'Security' }));
  expect(headings()).toContain('Could be stricter: Keys lie open.');
});

test('without notes the page does not promise more than that', async () => {
  history.replaceState(null, '', '/security');
  render(<App />);
  await screen.findByText('No open notes.');
  screen.getByText('AA:BB');
});

test('the password after a restart is turned on with the password', async () => {
  history.replaceState(null, '', '/security');
  render(<App />);
  await user.click(await button('Turn on…'));
  await type('Password', 'synthetic correct horse');
  await user.click(await button('Turn on'));
  const sent = { password: 'synthetic correct horse', on: true };
  await vi.waitFor(() => expect(asked).toEqual([['/api/restart', sent]]));
});

test('the password can be changed', async () => {
  history.replaceState(null, '', '/security');
  render(<App />);
  await user.click(await button('Change password'));
  await type('Current password', 'wrong');
  await type('New password', 'another synthetic one');
  await type('New password again', 'another synthetic one');
  answers['/api/password'] = refuse('password_wrong', 'This is not the password.');
  await user.click(await button('Change'));
  await screen.findByText('This is not the password.');
  expect(document.activeElement).toBe(screen.getByLabelText('Current password'));
  answers['/api/password'] = () => Response.json({ pass: 'synthetic-pass' });
  await user.click(await button('Change'));
  await screen.findByText(/Your password is changed/);
});

test('a session that has ended leads to signing in', async () => {
  render(<App />);
  await user.click(await button('Add a service'));
  await type('Name', 'x');
  await type('Address', 'http://nas');
  state = { ...state, signedIn: false };
  answers['/api/services'] = refuse('not_signed_in', 'Sign in first.');
  await user.click(await button('Save'));
  await screen.findByRole('heading', { name: 'Sign in' });
});
