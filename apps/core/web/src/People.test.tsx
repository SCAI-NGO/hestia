// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import type { People } from 'hestia-protocol';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { App } from './App.tsx';
import { FakeServer } from './testing.ts';

const password = 'synthetic correct horse battery staple';
const wait = { timeout: 10_000 };
const at = Date.parse('2037-03-02T12:00:00Z') / 1000;
const person = {
  role: 'member',
  state: 'active',
  you: false,
  since: at,
  bytes: 0,
  limit: null,
} as const;
const group: People = {
  people: [
    { ...person, id: 'c', username: 'chris', role: 'admin', you: true },
    { ...person, id: 'k', username: 'kim', state: 'suspended' },
    { ...person, id: 'l', username: 'lou', state: 'removed', deletedFrom: at },
    { ...person, id: 'r', username: 'robin', bytes: 2_500_000, limit: 5e9 },
  ],
  invitations: [
    { id: 'i', role: 'admin', renews: false, expiresAt: at },
    { id: 'j', role: 'member', renews: true, username: 'robin', expiresAt: at },
  ],
  defaultLimit: 1e10,
  log: [
    { at, event: 'person.suspended', actor: 'chris', subject: 'kim' },
    { at, event: 'person.removed', actor: 'chris', subject: null },
    { at, event: 'person.invited', actor: null, subject: null },
  ],
};

let server: FakeServer;
let user: UserEvent;
beforeEach(async () => {
  server = new FakeServer();
  user = userEvent.setup();
  vi.stubGlobal('fetch', server.fetch);
  await server.haveAccount(password);
  server.signedIn = true;
  server.people = group;
  history.replaceState(null, '', '/people');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const button = (name: string) => screen.findByRole('button', { name }, wait);
const choose = (name: RegExp) => user.click(screen.getByRole('radio', { name }));
const type = (text: string) => user.type(screen.getByLabelText('Your own password'), text);
const choices = () =>
  screen.getAllByRole('radio').map((radio) => (radio as HTMLInputElement).value);
const status = () => screen.getByRole('status').textContent;

test('an admin finds the page on their own one', async () => {
  history.replaceState(null, '', '/');
  render(<App />);
  const link = await screen.findByRole('link', { name: 'People' }, wait);
  expect(link.getAttribute('href')).toBe('/people');
});

test('nobody else does, also not by its address', async () => {
  server.people = null;
  render(<App />);
  await screen.findByRole('heading', { name: 'You are signed in' }, wait);
  expect(screen.queryByRole('link', { name: 'People' })).toBeNull();
  expect(location.pathname).toBe('/');
});

test('whoever is not signed in comes back to it afterwards', async () => {
  server.signedIn = false;
  render(<App />);
  await screen.findByRole('heading', { name: 'Sign in' }, wait);
  await user.type(screen.getByLabelText('Username'), 'chris');
  await user.type(screen.getByLabelText('Password'), password);
  await user.click(await button('Sign in'));
  await screen.findByRole('heading', { name: 'People' }, wait);
  expect(location.pathname).toBe('/people');
});

test('shows who is here, which links are open and what was done', async () => {
  render(<App />);
  await button('Change robin');
  const items = screen.getAllByRole('listitem').map(({ textContent }) => textContent);
  expect(items[0]).toContain('Someone newInvited as admin, until 2 Mar 2037');
  expect(items[1]).toContain('robinNew sign-in link, until 2 Mar 2037');
  expect(items[2]).toContain('chris (you)Admin');
  expect(items[3]).toContain('Member, suspended');
  expect(items[4]).toContain('Can still read until 2 Mar 2037');
  expect(items[5]).toContain('2.5 MB of 5 GB stored');
  expect(items[6]).toBe('2 Mar 2037: chris suspended kim');
  expect(items[7]).toBe('2 Mar 2037: chris removed someone who is gone');
  expect(items[8]).toBe('2 Mar 2037: Someone made an invitation');
  expect(screen.queryByRole('button', { name: 'Change chris' })).toBeNull();
});

test('invites with nothing but the password, and shows the link once', async () => {
  render(<App />);
  await user.click(await button('Invite someone'));
  await type(password);
  await user.click(await button('Make a link'));
  const link = `https://hestia.example/join#${server.secret}`;
  await screen.findByText(link, {}, wait);
  expect(server.acts).toEqual([{ act: 'invite', role: 'member', days: 7 }]);
  screen.getByRole('img', { name: /QR code/ });
  expect(status()).toBe('The link is ready.');
  await user.click(await button('Copy'));
  await button('Copied');
  expect(await navigator.clipboard.readText()).toBe(link);
  await user.click(await button('Done'));
  expect(screen.queryByText(link)).toBeNull();
});

test('invites an admin for a day, with a name', async () => {
  render(<App />);
  await user.click(await button('Invite someone'));
  await user.type(screen.getByLabelText('Username, if you like'), ' sam ');
  await choose(/^Admin/);
  await choose(/^1 day/);
  await type(password);
  await user.click(await button('Make a link'));
  await screen.findByText('The link is ready.', {}, wait);
  expect(server.acts).toEqual([{ act: 'invite', role: 'admin', days: 1, username: 'sam' }]);
});

test('a wrong password changes nothing', async () => {
  render(<App />);
  await user.click(await button('Change robin'));
  await choose(/^Suspend/);
  await type('wrong');
  await user.click(await button('Confirm'));
  await screen.findByText('This is not your password.', {}, wait);
  expect(server.acts).toEqual([]);
});

test.each([
  [/^Suspend/, 'suspend', 'robin is suspended.'],
  [/^Remove/, 'remove', 'robin is removed.'],
  [/^Make an admin/, 'make_admin', 'robin is an admin now.'],
])('changes a person: %s', async (name, change, said) => {
  render(<App />);
  await user.click(await button('Change robin'));
  await choose(name);
  await type(password);
  await user.click(await button('Confirm'));
  await screen.findByText(said, {}, wait);
  expect(server.acts).toEqual([{ act: 'change', id: 'r', change }]);
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe(said));
});

test('offers only what fits', async () => {
  render(<App />);
  await user.click(await button('Change kim'));
  expect(choices()).toEqual(['reinstate', 'remove']);
  await user.click(await button('Cancel'));
  await user.click(await button('Change lou'));
  expect(choices()).toEqual(['reinstate', 'link']);
});

test('makes a new sign-in link and says for whom', async () => {
  render(<App />);
  await user.click(await button('Change robin'));
  await type(password);
  await user.click(await button('Confirm'));
  await screen.findByText(/Send this link to robin/, {}, wait);
  expect(server.acts).toEqual([{ act: 'link', id: 'r' }]);
});

test('withdraws a link', async () => {
  render(<App />);
  await user.click(await button('Withdraw the link: Someone new'));
  await screen.findByText('The link no longer works.', {}, wait);
  expect(server.acts).toEqual([{ act: 'withdraw', id: 'i' }]);
});

test('someone who was removed is told until when they can fetch their data', async () => {
  server.people = null;
  server.more = { deletedFrom: at };
  history.replaceState(null, '', '/');
  render(<App />);
  const note = await screen.findByRole('alert', {}, wait);
  expect(within(note).getByText(/Until 2 Mar 2037 your apps can still read/)).toBeTruthy();
  expect(screen.queryByText('Home links')).toBeNull();
});

test('sets how much someone may store, an admin for themselves as well', async () => {
  render(<App />);
  await user.click(await button('Space for robin'));
  const field = screen.getByLabelText<HTMLInputElement>('How much this person may store, in GB');
  expect(field.value).toBe('5');
  expect(document.body.textContent).toContain('Empty: as everybody here, 10 GB.');
  await user.clear(field);
  await user.type(field, 'much');
  await type(password);
  await user.click(await button('Save'));
  await screen.findByText(/Give a number above 0/, {}, wait);
  // Nobody was asked for a proof that would have been wasted.
  expect(server.acts).toEqual([]);
  await user.clear(field);
  await user.type(field, '0,5');
  await user.click(await button('Save'));
  await vi.waitFor(() => expect(status()).toBe('The space for robin is set.'), wait);

  await user.click(await button('Space for chris'));
  await type(password);
  await user.click(await button('Save'));
  await vi.waitFor(() => expect(status()).toBe('The space for chris is set.'), wait);
  expect(server.acts).toEqual([
    { act: 'limit', id: 'r', bytes: 5e8 },
    { act: 'limit', id: 'c', bytes: null },
  ]);
});
