// @vitest-environment jsdom
// SPDX-License-Identifier: Apache-2.0
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { HestiaError } from 'hestia-client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { App } from './App.tsx';
import { NoteStore } from './note.ts';
import { start } from './start.ts';
import { deviceCode, FakeHestia, MemoryKeeper, passphrase } from './testing.ts';

let hestia: FakeHestia;
let keeper: MemoryKeeper;
let servers: string[];
let user: UserEvent;

beforeEach(() => {
  hestia = new FakeHestia();
  keeper = new MemoryKeeper();
  servers = [];
  user = userEvent.setup();
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

/** One page load, and the passphrase, if it is asked for. */
async function open() {
  await arrive();
  if (screen.queryByRole('button', { name: 'Unlock' })) await unlock();
}
async function unlock() {
  await user.type(screen.getByLabelText('Passphrase'), passphrase);
  await press('Unlock');
}
async function arrive() {
  cleanup();
  hestia.vault.lock();
  const connectTo = (server: string) => {
    if (!server.startsWith('http')) throw new HestiaError('refused', 'Not an address.');
    servers.push(server);
    return hestia;
  };
  render(<App {...(await start(keeper, connectTo))} />);
  await idle();
}
const idle = () => waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
const field = () => screen.getByLabelText<HTMLTextAreaElement>('Your note');
const other = () => screen.getByLabelText<HTMLTextAreaElement>(/^On the server/);
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const press = async (name: string) => {
  await user.click(button(name));
  await idle();
};
const write = async (text: string) => {
  await user.clear(field());
  await user.type(field(), text);
};
const status = () => screen.getByRole('status').textContent;
const alert = () => screen.getByRole('alert').textContent;

/** Another browser of the same person. */
async function elsewhere(text: string) {
  const store = new NoteStore(new MemoryKeeper(), hestia.records);
  await store.save(text, hestia.stored?.rev ?? 0);
}

describe('connecting', () => {
  beforeEach(() => {
    hestia.connected = false;
  });

  test('takes the address of a server and remembers it', async () => {
    await open();
    expect(screen.queryByLabelText('Your note')).toBeNull();
    const address = screen.getByLabelText<HTMLInputElement>('Your server');
    expect(address.value).toBe('http://localhost:8080');
    await user.clear(address);
    await user.type(address, 'https://hestia.example');
    await press('Connect');
    expect(hestia.left).toBe(1);
    // Not before the person is back and signed in.
    expect(keeper.entries.server).toBeUndefined();
    hestia.completed = 'signed-in';
    await open();
    hestia.completed = 'nothing-to-do';
    expect(keeper.entries.server).toBe('https://hestia.example');
    await open();
    expect(servers.at(-1)).toBe('https://hestia.example');
  });

  test.each<[string, FakeHestia['completed']]>([
    ['declining', 'declined'],
    ['a refusal', new HestiaError('refused', 'No.')],
    ['coming back without an answer', 'nothing-to-do'],
  ])('%s leaves the address from before in place', async (_, completed) => {
    keeper.entries.server = 'https://old.example';
    await open();
    await user.clear(screen.getByLabelText('Your server'));
    await user.type(screen.getByLabelText('Your server'), 'https://new.example');
    await press('Connect');
    hestia.completed = completed;
    await open();
    expect(keeper.entries.server).toBe('https://old.example');
    expect(servers.at(-1)).toBe('https://old.example');
    // To try again without typing it anew.
    expect(screen.getByLabelText<HTMLInputElement>('Your server').value).toBe(
      'https://new.example',
    );
  });

  test('while the server cannot be reached on the way back, a reload tries it again', async () => {
    await open();
    await user.clear(screen.getByLabelText('Your server'));
    await user.type(screen.getByLabelText('Your server'), 'https://new.example');
    await press('Connect');
    hestia.completed = new HestiaError('unreachable', 'The server cannot be reached.');
    const complete = vi.spyOn(hestia, 'completeSignIn');
    await open();
    expect(alert()).toContain('cannot be reached');
    // Asked once: the address from before has nothing to do with it.
    expect(complete).toHaveBeenCalledTimes(1);
    hestia.completed = 'signed-in';
    await open();
    expect(keeper.entries.server).toBe('https://new.example');
  });

  test('says what is wrong with an address, and keeps the old one', async () => {
    await open();
    await user.clear(screen.getByLabelText('Your server'));
    await user.type(screen.getByLabelText('Your server'), 'nonsense');
    await press('Connect');
    expect(alert()).toContain('Not an address.');
    expect(keeper.entries.server).toBeUndefined();
  });

  test('says when the server cannot be reached, was declined or refused', async () => {
    hestia.reachable = false;
    await open();
    await press('Connect');
    expect(alert()).toMatch(/cannot be reached/);
    hestia.completed = 'declined';
    await open();
    expect(status()).toMatch(/declined/);
    hestia.completed = new HestiaError('refused', 'This sign-in is too old.');
    await open();
    expect(alert()).toContain('This sign-in is too old.');
  });
});

test('a note is saved, and there again after a reload', async () => {
  await open();
  expect(status()).toMatch(/no note on the server yet/);
  await write('A synthetic note.');
  await press('Save');
  expect(status()).toMatch(/Saved/);
  await open();
  expect(field().value).toBe('A synthetic note.');
  await write('Changed.');
  await press('Save');
  expect(hestia.stored?.rev).toBe(2);
});

describe('the key', () => {
  const type = (label: string, text: string) => user.type(screen.getByLabelText(label), text);

  test('is made on the first device, with a passphrase typed twice', async () => {
    hestia.vaultState = 'none';
    await open();
    expect(screen.queryByLabelText('Your note')).toBeNull();
    await type('Passphrase', passphrase);
    await type('Passphrase again', 'something else');
    expect(document.body.textContent).toContain('not the same yet');
    expect(button('Create').disabled).toBe(true);
    await user.clear(screen.getByLabelText('Passphrase again'));
    await type('Passphrase again', passphrase);
    await press('Create');
    expect(status()).toMatch(/no note on the server yet/);
    expect(field().value).toBe('');
  });

  test.each([deviceCode, 'SYNTHETIC-KEY'])('is brought over with %s', async (code) => {
    hestia.vaultState = 'none';
    hestia.vaultExists = true;
    await open();
    // Whoever overlooks the second button gets there as well.
    await type('Passphrase', passphrase);
    await type('Passphrase again', passphrase);
    await press('Create');
    expect(alert()).toMatch(/vault already/);
    await type('Code or recovery key', 'wrong');
    await type('Passphrase for this browser', passphrase);
    await press('Join');
    expect(alert()).toMatch(/wrong/);
    await user.clear(screen.getByLabelText('Code or recovery key'));
    await type('Code or recovery key', code);
    await press('Join');
    expect(field().value).toBe('');
  });

  test('is locked after every page load, and a wrong passphrase does not open it', async () => {
    await arrive();
    await type('Passphrase', 'wrong');
    await press('Unlock');
    expect(alert()).toMatch(/not the passphrase/);
    expect(screen.queryByLabelText('Your note')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use the passkey' })).toBeNull();
    hestia.passkey = true;
    await arrive();
    await press('Use the passkey');
    expect(field().value).toBe('');
  });

  test('can be shared, written down and guarded by a passkey', async () => {
    await open();
    await press('Let another device in');
    expect(alert()).toMatch(/not the passphrase/);
    await type('Your passphrase', passphrase);
    await press('Let another device in');
    expect(screen.getByLabelText<HTMLInputElement>('Code for the other device').value).toBe(
      deviceCode,
    );
    await type('Your passphrase', passphrase);
    await press('Make a recovery key');
    expect(screen.queryByLabelText('Code for the other device')).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('Recovery key').value).toBe('SYNTHETIC-KEY');
    await type('Your passphrase', passphrase);
    await press('Unlock with a passkey');
    expect(hestia.passkey).toBe(true);
  });

  test('signing out all other devices gives a new recovery key at once', async () => {
    await open();
    await type('Your passphrase', passphrase);
    await press('Sign out all other devices');
    expect(hestia.done).toEqual(['others removed', 'recovery key']);
    expect(screen.getByLabelText<HTMLInputElement>('Recovery key').value).toBe('SYNTHETIC-KEY');
  });

  test('was changed by another device: what is typed stays, and this one joins again', async () => {
    await open();
    await write('typed since');
    hestia.keyChanged = true;
    await press('Save');
    expect(field().value).toBe('typed since');
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    await type('Code or recovery key', deviceCode);
    await type('Passphrase for this browser', passphrase);
    await press('Join');
    await press('Save');
    expect(status()).toMatch(/Saved/);
  });

  test('is not used for other data, unless the person takes it there', async () => {
    await open();
    await write('typed since');
    hestia.otherData = true;
    await press('Save');
    expect(alert()).toMatch(/other data/);
    expect(hestia.written).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(document.body.textContent).toContain('not yours');
    await type('Passphrase', 'wrong');
    await press('Take my key there');
    expect(alert()).toMatch(/not the passphrase/);
    await user.clear(screen.getByLabelText('Passphrase'));
    await type('Passphrase', passphrase);
    await press('Take my key there');
    expect(field().value).toBe('typed since');
    await press('Save');
    expect(status()).toMatch(/Saved/);
  });

  test('was locked in another tab: what is typed stays', async () => {
    await open();
    await write('typed since');
    hestia.vault.lock();
    await press('Save');
    await unlock();
    expect(field().value).toBe('typed since');
  });
});

describe('when another browser was faster', () => {
  beforeEach(async () => {
    await open();
    await write('one');
    await press('Save');
    await elsewhere('theirs');
    await write('mine');
    await press('Save');
  });

  test('both texts are shown and nothing is overwritten', () => {
    expect([field().value, other().value]).toEqual(['mine', 'theirs']);
    expect(hestia.stored?.rev).toBe(2);
    // Saving goes only through the choice.
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  test('keeping mine writes on top of it', async () => {
    await press('Keep mine');
    expect(hestia.written.at(-1)).toMatchObject({ base: 2, rev: 3 });
    expect(status()).toMatch(/Saved/);
    await open();
    expect(field().value).toBe('mine');
  });

  test('keeping theirs writes nothing, and saving goes on from there', async () => {
    const before = hestia.written.length;
    await press('Keep theirs');
    expect(field().value).toBe('theirs');
    expect(hestia.written.length).toBe(before);
    await write('after');
    await press('Save');
    expect(hestia.stored?.rev).toBe(3);
  });

  test('a third version on the way is shown in its turn', async () => {
    await elsewhere('a third');
    await press('Keep mine');
    expect([field().value, other().value]).toEqual(['mine', 'a third']);
  });
});

/** What has the focus at the very moment when `selector` first finds something: whatever comes later could take the focus from a field already tapped. */
const nextWithFocus = (selector: string) =>
  new Promise<Element | null>((resolve) => {
    new MutationObserver((_, observer) => {
      if (!document.querySelector(selector)) return;
      observer.disconnect();
      resolve(document.activeElement);
    }).observe(document.body, { childList: true, subtree: true });
  });

test('a question takes the focus together with its appearing, not after it', async () => {
  await open();
  await write('mine');
  await press('Save');
  hestia.stored = null;
  const seen = nextWithFocus('.decision');
  await press('Load');
  expect((await seen)?.textContent).toBe('Nothing on the server');
});

test('loading does not overwrite what is not saved yet', async () => {
  await open();
  await write('one');
  await press('Save');
  await write('more');
  await press('Load');
  expect([field().value, other().value]).toEqual(['more', 'one']);
  await press('Keep theirs');
  await elsewhere('two');
  await press('Load');
  expect(field().value).toBe('two');
  expect(screen.queryByRole('button', { name: 'Keep mine' })).toBeNull();
});

test('a lost answer to a write is no conflict', async () => {
  await open();
  await write('one');
  hestia.loseAnswer = true;
  await press('Save');
  expect(alert()).toMatch(/cannot be reached/);
  expect(field().value).toBe('one');
  await press('Save');
  expect(status()).toMatch(/Saved/);
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a note that does not open is only replaced after a warning', async () => {
  await open();
  await elsewhere('one');
  hestia.spoil();
  await open();
  expect(alert()).toMatch(/cannot be opened/);
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  // There is nothing to replace it with yet.
  expect(button('Replace it with my note').disabled).toBe(true);
  await write('mine');
  expect(hestia.stored?.rev).toBe(1);
  await press('Replace it with my note');
  expect(hestia.written.at(-1)).toMatchObject({ base: 1, rev: 2 });
  expect(status()).toMatch(/Saved/);
});

test('an older revision is not applied, but shown, and can be built on', async () => {
  await open();
  await write('one');
  await press('Save');
  const old = hestia.stored;
  await write('two');
  await press('Save');
  hestia.stored = old;
  await press('Load');
  expect([field().value, other().value]).toEqual(['two', 'one']);
  expect(alert()).toMatch(/older note.*different server/);
  await press('Save my note on top of it');
  expect(hestia.written.at(-1)).toMatchObject({ base: 1, rev: 3 });

  hestia.stored = null;
  await press('Load');
  expect(alert()).toMatch(/no longer has your note.*different server/);
  await press('Save my note again');
  expect(hestia.written.at(-1)).toMatchObject({ base: 0, rev: 4 });
});

test('when the access ends, what was typed survives connecting again', async () => {
  await open();
  await write('one');
  await press('Save');
  await write('typed since');
  hestia.connected = false;
  await press('Save');
  expect(alert()).toMatch(/access has ended/);
  expect(field().value).toBe('typed since');
  await press('Connect');
  hestia.connected = true;
  await open();
  expect([field().value, other().value]).toEqual(['typed since', 'one']);
});

describe('the only copy of a note is never lost', () => {
  /** Away to the server and back. */
  const reconnect = async () => {
    await press('Connect');
    hestia.connected = true;
    await open();
  };
  let first: FakeHestia['stored'];
  beforeEach(async () => {
    await open();
    await write('one');
    await press('Save');
    first = hestia.stored;
    await write('two');
    await press('Save');
  });

  test('when the server loses it and the access ends', async () => {
    hestia.stored = null;
    hestia.connected = false;
    await press('Load');
    expect(alert()).toMatch(/what you typed is kept/);
    expect(field().value).toBe('two');
    await reconnect();
    expect(field().value).toBe('two');
    expect(alert()).toMatch(/no longer has your note/);
  });

  test.each(['gone', 'older', 'unreadable'])(
    'when it is %s and the person disconnects and connects again',
    async (kind) => {
      if (kind === 'gone') hestia.stored = null;
      if (kind === 'older') hestia.stored = first;
      if (kind === 'unreadable') hestia.spoil();
      await press('Load');
      await press('Disconnect');
      expect(field().value).toBe('two');
      await reconnect();
      expect(field().value).toBe('two');
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    },
  );

  test('when it is gone, and only connecting again shows it', async () => {
    hestia.stored = null;
    await press('Disconnect');
    await reconnect();
    expect(field().value).toBe('two');
  });

  test('when the page opens twice before it is saved again', async () => {
    hestia.connected = false;
    await press('Load');
    await press('Connect');
    hestia.stored = null;
    await open();
    // Neither is lost by going there again without having unlocked it.
    await press('Connect');
    hestia.connected = true;
    await open();
    expect(field().value).toBe('two');
    await press('Save my note again');
    expect(sessionStorage.getItem('draft')).toBeNull();
  });

  test('and the draft goes once the person takes the other text', async () => {
    await write('three');
    hestia.connected = false;
    await press('Load');
    await reconnect();
    expect(sessionStorage.getItem('draft')).not.toBeNull();
    // Browsers write it to the disk, so it must not be readable there.
    expect(atob(sessionStorage.getItem('draft') ?? '')).not.toContain('three');
    await press('Keep theirs');
    expect(sessionStorage.getItem('draft')).toBeNull();
  });
});

describe('leaving the page', () => {
  const leave = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

  test('warns while there is unsaved text, and only then', async () => {
    await open();
    expect(leave()).toBe(false);
    await write('one');
    expect(leave()).toBe(true);
    await press('Save');
    expect(leave()).toBe(false);
    hestia.stored = null;
    await press('Load');
    expect(leave()).toBe(true);
  });

  test('does not warn on the way to the server, but again if that fails', async () => {
    await open();
    await write('one');
    hestia.connected = false;
    await press('Save');
    hestia.reachable = false;
    await press('Connect');
    expect(leave()).toBe(true);
    hestia.reachable = true;
    await press('Connect');
    expect(leave()).toBe(false);
    // Back, to the page as the browser has kept it.
    window.dispatchEvent(new Event('pageshow'));
    expect(leave()).toBe(true);
  });
});

test('an older note that does not open either is called lost if replaced', async () => {
  await open();
  await write('one');
  await press('Save');
  await write('two');
  await press('Save');
  hestia.spoil(1);
  await press('Load');
  expect(alert()).toMatch(/older note.*cannot be opened.*lost for good/);
  expect(screen.queryByLabelText(/^On the server/)).toBeNull();
  expect(button('Replace it with my note').className).toBe('danger');
});

test('a note that is too long is refused before it is sent', async () => {
  await open();
  await user.click(field());
  await user.paste('a'.repeat(1_048_577));
  await press('Save');
  expect(alert()).toMatch(/1 MiB/);
  expect(hestia.written).toEqual([]);
});

test('disconnecting forgets the access and keeps the key', async () => {
  await open();
  await write('one');
  await press('Save');
  await press('Disconnect');
  expect(hestia.connected).toBe(false);
  expect(screen.queryByLabelText('Your note')).toBeNull();
  hestia.connected = true;
  await open();
  expect(field().value).toBe('one');
});
