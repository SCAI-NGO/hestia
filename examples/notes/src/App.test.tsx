// @vitest-environment jsdom
// SPDX-License-Identifier: Apache-2.0
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { HestiaError } from 'hestia-client';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { App } from './App.tsx';
import { NoteStore } from './note.ts';
import { start } from './start.ts';
import { FakeHestia, MemoryKeeper } from './testing.ts';
import { openVault } from './vault.ts';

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

/** One page load. */
async function open() {
  cleanup();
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

/** Another browser of the same person, with the same vault. */
async function elsewhere(text: string) {
  const vault = keeper.entries.vault;
  if (!vault) throw new Error('There is no vault yet.');
  const store = new NoteStore(openVault(vault), new MemoryKeeper(), hestia.records);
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
  expect(status()).toMatch(/Saved.*revision 1/);
  await open();
  expect(field().value).toBe('A synthetic note.');
  await write('Changed.');
  await press('Save');
  expect(status()).toMatch(/revision 2/);
  expect(keeper.entries.vault?.key.extractable).toBe(false);
});

test('it says that the key is only in this browser', async () => {
  await open();
  expect(document.body.textContent).toContain(
    "This example keeps its key only in this browser. Clear the browser's data and your note is lost.",
  );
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
    expect(status()).toMatch(/revision 3/);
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

test('a question takes the focus together with its appearing, not after it', async () => {
  await open();
  await write('mine');
  await press('Save');
  hestia.stored = null;
  const app = await start(keeper, () => hestia);
  cleanup();
  const focused = await focusAtFirst(<App {...app} />, '.decision');
  expect(focused?.textContent).toBe('Nothing on the server');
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
  expect(alert()).toMatch(/revision 1.*revision 2.*different server/);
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
    expect(field().value).toBe('two');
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
    expect(sessionStorage.getItem('draft')).toBe('three');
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
  if (hestia.stored) hestia.stored = { ...hestia.stored, rev: 1 };
  await press('Load');
  expect(alert()).toMatch(/revision 1.*revision 2.*cannot be opened.*lost for good/);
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
  const { vault } = keeper.entries;
  await press('Disconnect');
  expect(hestia.connected).toBe(false);
  expect(screen.queryByLabelText('Your note')).toBeNull();
  hestia.connected = true;
  await open();
  expect(field().value).toBe('one');
  expect(keeper.entries.vault).toBe(vault);
});

test('two tabs opened for the first time at once share one vault', async () => {
  const [one, two] = await Promise.all([start(keeper, () => hestia), start(keeper, () => hestia)]);
  await one.store.save('one', 0);
  expect(await two.store.load()).toMatchObject({ text: 'one' });
});
