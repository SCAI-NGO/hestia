// SPDX-License-Identifier: Apache-2.0
import { afterEach, beforeEach, describe, expect, setSystemTime, spyOn, test } from 'bun:test';
import { type Format, Keyring, type Stretch, type VaultErrorCode } from '../src/index.ts';
import { argon2, stretching } from '../src/passphrase.ts';
import { Authenticator, MemoryBackend, MemoryStore } from './fakes.ts';

const passphrase = 'synthetic correct horse';
const other = 'another synthetic staple';
const day = 86_400_000;

// Dozens of passphrases are typed here. What the real ones cost is part of the test vectors.
Object.assign(stretching, { memory: 256, passes: 2 });

let backend: MemoryBackend;
let authenticator: Authenticator;
beforeEach(() => {
  backend = new MemoryBackend();
  authenticator = new Authenticator();
});
afterEach(() => {
  setSystemTime();
});

/** A tab: with the same store, another one of the same device. */
const open = (store = new MemoryStore()) =>
  Object.assign(
    new Keyring({
      name: 'example.notes',
      appName: 'Notes',
      store,
      backend,
      locks: { request: (async (_: string, work: () => unknown) => work()) as never },
      passkeys: authenticator,
    }),
    { store },
  );
const created = async () => {
  const device = open();
  await device.create(passphrase);
  return device;
};
const fails = async (work: Promise<unknown>, code: VaultErrorCode) =>
  expect(work).rejects.toMatchObject({ name: 'VaultError', code });

const seal = (format: Format) => format.seal('notes', 'one', 1, { value: 'synthetic' });
/** What `from` writes, `to` reads. */
async function shares(from: Keyring, to: Keyring): Promise<void> {
  const [writer, reader] = [await from.format(), await to.format()];
  const { id } = await reader.ref('notes', 'one');
  const opened = await reader.open('notes', id, 1, false, await seal(writer));
  expect(opened).toEqual({ key: 'one', value: 'synthetic' });
}

describe('the passphrase stretched elsewhere', () => {
  const keyring = (stretch?: Stretch, store = new MemoryStore()) =>
    new Keyring({
      name: 'example.notes',
      appName: 'Notes',
      store,
      backend,
      locks: { request: (async (_: string, work: () => unknown) => work()) as never },
      ...(stretch && { stretch }),
    });

  test('gets the bytes to stretch and how, and gives the same key', async () => {
    const store = new MemoryStore();
    await keyring(undefined, store).create('Zwo\u0308lf\u00a0synthetische');
    const asked: string[] = [];
    const elsewhere = keyring(async (bytes, how) => {
      asked.push(new TextDecoder().decode(bytes));
      expect(how).toMatchObject({ memory: 256, passes: 2 });
      expect(how.salt).toHaveLength(16);
      return argon2(bytes, how);
    }, store);
    await elsewhere.unlock({ passphrase: 'Zwo\u0308lf\u00a0synthetische' });
    expect(await elsewhere.state()).toBe('unlocked');
    expect(asked).toEqual(['Zwölf synthetische']);
  });

  test('is asked for each passphrase, also a new one', async () => {
    let asked = 0;
    const elsewhere = keyring((bytes, how) => {
      asked++;
      return argon2(bytes, how);
    });
    await elsewhere.create(passphrase);
    await elsewhere.changePassphrase({ passphrase }, other);
    expect(asked).toBe(4);
    await fails(elsewhere.unlock({ passphrase }), 'wrong_passphrase');
  });

  test('is refused if it does not give 32 bytes', async () => {
    const store = new MemoryStore();
    await expect(keyring(async () => new Uint8Array(16), store).create(passphrase)).rejects.toThrow(
      '32 bytes',
    );
    expect(store.entries.size).toBe(0);
  });
});

describe('a new vault', () => {
  test('is locked after a reload, and opens with the passphrase only', async () => {
    const device = open();
    expect(await device.state()).toBe('none');
    await device.create(passphrase);
    expect(await device.state()).toBe('unlocked');

    const reloaded = open(device.store);
    expect(await reloaded.state()).toBe('locked');
    await fails(reloaded.format(), 'locked');
    await fails(reloaded.unlock({ passphrase: other }), 'wrong_passphrase');
    expect(await reloaded.state()).toBe('locked');
    await reloaded.unlock({ passphrase });
    await shares(device, reloaded);
    reloaded.lock();
    await fails(reloaded.format(), 'locked');
  });

  test('takes the passphrase however a keyboard spells it', async () => {
    const device = open();
    await device.create('Zwölf\u00a0Hühner im Hof');
    device.lock();
    await device.unlock({ passphrase: 'Zwo\u0308lf Hu\u0308hner im Hof' });
  });

  test('needs a passphrase of at least 12 characters', async () => {
    const device = open();
    for (const weak of ['', 'elevenchars', `short${' '.repeat(20)}`]) {
      expect(() => device.create(weak)).toThrow(
        expect.objectContaining({ code: 'weak_passphrase' }),
      );
    }
    expect(await device.state()).toBe('none');
  });

  test('is not made where there is one already, or data of one', async () => {
    const device = await created();
    await fails(device.create(passphrase), 'vault_exists');
    await fails(open().create(passphrase), 'vault_exists');
    backend = new MemoryBackend();
    backend.stored = true;
    const late = open();
    await fails(late.create(passphrase), 'vault_exists');
    expect(await late.state()).toBe('none');
  });

  test('a backend that breaks off before it knows the vault hears of it later', async () => {
    const device = open();
    backend.fails = { on: 'put', when: 'before' };
    await device.create(passphrase);
    await expect(device.format()).rejects.toThrow('unreachable');
    backend.fails = undefined;
    await device.format();
    await fails(open().create(passphrase), 'vault_exists');
  });

  test('if only the answer of the backend is lost, all is well', async () => {
    const device = open();
    backend.fails = { on: 'put', when: 'after' };
    await device.create(passphrase);
    backend.fails = undefined;
    await device.format();
  });

  test('no key is in the store or on the backend, and none can be exported', async () => {
    const imported = spyOn(crypto.subtle, 'unwrapKey');
    const generated = spyOn(crypto.subtle, 'exportKey');
    const device = await created();
    await device.createRecoveryKey({ passphrase });
    await device.createDeviceCode({ passphrase });
    expect(generated).not.toHaveBeenCalled();
    // The keys that stay in memory are HKDF keys, which WebCrypto never gives out.
    const kept = imported.mock.calls.filter(([, , , , algorithm]) => algorithm === 'HKDF');
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.every(([, , , , , extractable]) => extractable === false)).toBe(true);
    imported.mockRestore();
    generated.mockRestore();
    const text = JSON.stringify([...device.store.entries]);
    expect(text).not.toContain(passphrase);
    expect(Object.keys(device.store.entries.values().next().value as object).sort()).toEqual([
      'format',
      'keys',
      'passphrase',
      'space',
      'typedAt',
    ]);
  });
});

describe('what lies on the device', () => {
  test.each([
    ['fewer passes', { passes: 1 }],
    ['less memory', { memory: 128 }],
    ['another salt', { salt: 'AAAAAAAAAAAAAAAAAAAAAA' }],
  ])('%s: it does not open any more', async (_, change) => {
    const device = await created();
    const [place, kept] = [...device.store.entries][0] as [string, { passphrase: object }];
    device.store.entries.set(place, { ...kept, passphrase: { ...kept.passphrase, ...change } });
    await fails(open(device.store).unlock({ passphrase }), 'wrong_passphrase');
  });

  test('a new passphrase replaces the old one', async () => {
    const device = await created();
    await fails(device.changePassphrase({ passphrase: other }, other), 'wrong_passphrase');
    await device.changePassphrase({ passphrase }, other);
    const reloaded = open(device.store);
    await fails(reloaded.unlock({ passphrase }), 'wrong_passphrase');
    await reloaded.unlock({ passphrase: other });
    await shares(device, reloaded);
  });

  test('forgotten, it is gone, in the other tab too', async () => {
    const device = await created();
    const tab = open(device.store);
    await tab.unlock({ passphrase });
    await device.forget();
    expect(await device.state()).toBe('none');
    expect(await tab.state()).toBe('none');
    await fails(tab.format(), 'locked');
    await fails(tab.unlock({ passphrase }), 'no_vault');
  });
});

describe('a passkey', () => {
  test('opens the vault, and the passphrase still does', async () => {
    const device = await created();
    expect(await device.hasPasskey()).toBe(false);
    await fails(device.unlock({ passkey: true }), 'passkey_failed');
    await fails(device.addPasskey({ passphrase: other }, 'Chris'), 'wrong_passphrase');
    await device.addPasskey({ passphrase }, 'Chris');
    for (const proof of [{ passkey: true }, { passphrase }] as const) {
      const reloaded = open(device.store);
      expect(await reloaded.hasPasskey()).toBe(true);
      await reloaded.unlock(proof);
      await shares(device, reloaded);
    }
  });

  test('goes on working after the passphrase was changed with it', async () => {
    const device = await created();
    await device.addPasskey({ passphrase }, 'Chris');
    await device.changePassphrase({ passkey: true }, other);
    device.lock();
    await device.unlock({ passkey: true });
    device.lock();
    await device.unlock({ passphrase: other });
  });

  test('does not do for longer than a week', async () => {
    const device = await created();
    await device.addPasskey({ passphrase }, 'Chris');
    const start = Date.now();
    setSystemTime(start + 6 * day);
    await device.unlock({ passkey: true });
    setSystemTime(start + 7 * day + 60_000);
    await fails(device.unlock({ passkey: true }), 'passphrase_needed');
    await device.unlock({ passphrase });
    await device.unlock({ passkey: true });
  });

  test('of another device, or a removed one, opens nothing', async () => {
    const device = await created();
    await device.addPasskey({ passphrase }, 'Chris');
    authenticator = new Authenticator();
    await authenticator.create('', '', new Uint8Array(32));
    await fails(open(device.store).unlock({ passkey: true }), 'passkey_failed');
    await device.removePasskey();
    expect(await device.hasPasskey()).toBe(false);
    await fails(device.unlock({ passkey: true }), 'passkey_failed');
    await device.unlock({ passphrase });
  });
});

describe('the recovery key', () => {
  test('brings the vault to a new device, as often as needed', async () => {
    const device = await created();
    await fails(device.createRecoveryKey({ passphrase: other }), 'wrong_passphrase');
    const key = await device.createRecoveryKey({ passphrase });
    for (let i = 0; i < 2; i++) {
      const fresh = open();
      await fresh.restore(key.toLowerCase(), other);
      await shares(device, fresh);
      fresh.lock();
      await fresh.unlock({ passphrase: other });
    }
  });

  test('a new one ends the one before', async () => {
    const device = await created();
    const first = await device.createRecoveryKey({ passphrase });
    const second = await device.createRecoveryKey({ passphrase });
    await fails(open().restore(first, other), 'bad_code');
    await open().restore(second, other);
  });

  test('is shown even if only the answer was lost, since it has replaced the old one', async () => {
    const device = await created();
    await device.createRecoveryKey({ passphrase });
    backend.fails = { on: 'put', when: 'after' };
    const recovery = await device.createRecoveryKey({ passphrase });
    backend.fails = undefined;
    const restored = open();
    await restored.restore(recovery, other);
    await shares(device, restored);
  });

  test('a changed envelope is refused', async () => {
    const device = await created();
    const key = await device.createRecoveryKey({ passphrase });
    const envelope = backend.envelopes.get('recovery');
    for (const at of [0, 15, 16, 30, 75]) {
      const body = envelope?.body.slice() ?? new Uint8Array();
      body[at] = (body[at] ?? 0) ^ 1;
      backend.envelopes.set('recovery', { rev: 1, endsAt: Number.POSITIVE_INFINITY, body });
      const fresh = open();
      await fails(fresh.restore(key, other), 'bad_code');
      expect(await fresh.state()).toBe('none');
    }
  });

  test('is not needed where there is another vault', async () => {
    const key = await (await created()).createRecoveryKey({ passphrase });
    const first = backend;
    backend = new MemoryBackend();
    const device = await created();
    backend = first;
    await fails(open(device.store).restore(key, other), 'vault_exists');
  });
});

describe('a device code', () => {
  test('lets one device in, once', async () => {
    const device = await created();
    const { code, used, expiresAt } = await device.createDeviceCode({ passphrase });
    expect(code).toMatch(/^hestia-device:1:[\w-]{43}:https:\/\/backend\.example$/);
    expect(expiresAt).toBeGreaterThan(Date.now() / 1000 + 590);
    expect(await used()).toBe(false);
    const fresh = open();
    await fresh.join(code, other);
    expect(await fresh.state()).toBe('unlocked');
    expect(await used()).toBe(true);
    await shares(device, fresh);
    await fails(open().join(code, other), 'bad_code');
  });

  test('ends after ten minutes, or when it is cancelled', async () => {
    const device = await created();
    const late = await device.createDeviceCode({ passphrase });
    const cancelled = await device.createDeviceCode({ passphrase });
    await cancelled.cancel();
    await fails(open().join(cancelled.code, other), 'bad_code');
    setSystemTime(Date.now() + 601_000);
    await fails(open().join(late.code, other), 'bad_code');
    expect(await late.used()).toBe(false);
  });

  test('a device that has joined stays in, even if the used code could not be removed', async () => {
    const [device, joining] = [await created(), open()];
    const { code } = await device.createDeviceCode({ passphrase });
    backend.fails = { on: 'delete', when: 'before' };
    await joining.join(code, other);
    backend.fails = undefined;
    await shares(device, joining);
  });

  test('its label says nothing about the secret, and another backend is named', async () => {
    const device = await created();
    const { code } = await device.createDeviceCode({ passphrase });
    const secret = code.split(':')[2] ?? '';
    const labels = await backend.labels();
    expect(labels.find((label) => label.startsWith('device.'))).toMatch(/^device\.[0-9a-f]{32}$/);
    expect(labels.join()).not.toContain(
      Buffer.from(secret, 'base64url').toString('hex').slice(0, 8),
    );
    const elsewhere = `hestia-device:1:${secret}:https://other.example`;
    await expect(open().join(elsewhere, other)).rejects.toThrow('other.example');
    await fails(open().join('hestia-device:1:short:https://backend.example', other), 'bad_code');
  });
});

describe('after removing all other devices', () => {
  test('they cannot read what is written, and join again', async () => {
    const [device, lost] = [await created(), open()];
    await lost.join((await device.createDeviceCode({ passphrase })).code, other);
    const recovery = await device.createRecoveryKey({ passphrase });
    const pending = await device.createDeviceCode({ passphrase });
    const old = await seal(await lost.format());
    const lostFormat = await lost.format();

    await fails(device.removeOtherDevices({ passphrase: other }), 'wrong_passphrase');
    expect(backend.othersEnded).toBe(0);
    await device.removeOtherDevices({ passphrase });
    expect(backend.othersEnded).toBe(1);
    expect(await backend.labels()).toEqual(['vault']);

    // The names stay, so records are found again, and what was written before is still readable.
    const format = await device.format();
    const { id } = await format.ref('notes', 'one');
    expect(id).toEqual((await lostFormat.ref('notes', 'one')).id);
    expect(await format.open('notes', id, 1, false, old)).toMatchObject({ value: 'synthetic' });
    const fresh = await seal(format);
    await fails(lostFormat.open('notes', id, 1, false, fresh), 'unreadable');

    // The next time the lost device comes, if it ever gets in, it is told.
    const back = open(lost.store);
    await back.unlock({ passphrase: other });
    await fails(back.format(), 'key_changed');
    await fails(back.restore(recovery, other), 'bad_code');
    await fails(back.join(pending.code, other), 'bad_code');
    await back.join((await device.createDeviceCode({ passphrase })).code, other);
    await shares(device, back);

    // And it survives a reload, together with a new recovery key.
    const reloaded = open(device.store);
    await reloaded.unlock({ passphrase });
    await shares(reloaded, back);
    const restored = open();
    await restored.restore(await device.createRecoveryKey({ passphrase }), other);
    await shares(device, restored);
  });

  test('a recovery key made after it broke off half way is good', async () => {
    const device = await created();
    backend.fails = { on: 'put', when: 'before' };
    await expect(device.removeOtherDevices({ passphrase })).rejects.toThrow('unreachable');
    backend.fails = undefined;
    const recovery = await device.createRecoveryKey({ passphrase });
    await device.format();
    const restored = open();
    await restored.restore(recovery, other);
    await shares(device, restored);
  });

  test('a removed device that has signed in again can neither let in, nor remove, nor recover', async () => {
    const [device, lost] = [await created(), open()];
    await lost.join((await device.createDeviceCode({ passphrase })).code, other);
    await device.removeOtherDevices({ passphrase });
    const recovery = await device.createRecoveryKey({ passphrase });
    backend.othersEnded = 0;
    const proof = { passphrase: other };
    await fails(lost.createRecoveryKey(proof), 'key_changed');
    await fails(lost.createDeviceCode(proof), 'key_changed');
    await fails(lost.removeOtherDevices(proof), 'key_changed');
    expect(backend.othersEnded).toBe(0);
    const restored = open();
    await restored.restore(recovery, other);
    await shares(device, restored);
  });

  test('a tab of a removed device that is still open is told once the device has signed in again', async () => {
    const [device, lost] = [await created(), open()];
    await lost.join((await device.createDeviceCode({ passphrase })).code, other);
    await lost.format();
    await device.removeOtherDevices({ passphrase });
    backend.signedIn = 'again';
    await fails(lost.format(), 'key_changed');
  });

  test('another tab has to unlock again before it writes', async () => {
    const device = await created();
    const tab = open(device.store);
    await tab.unlock({ passphrase });
    await device.removeOtherDevices({ passphrase });
    await fails(tab.format(), 'locked');
    await tab.unlock({ passphrase });
    await shares(device, tab);
  });

  test('the passkey still opens it', async () => {
    const device = await created();
    await device.addPasskey({ passphrase }, 'Chris');
    await device.removeOtherDevices({ passkey: true });
    const reloaded = open(device.store);
    await reloaded.unlock({ passkey: true });
    await shares(device, reloaded);
  });

  test.each(['endOthers', 'get', 'labels', 'delete', 'put'])(
    'a backend that breaks off at %s leaves nothing half done',
    async (on) => {
      const device = await created();
      const recovery = await device.createRecoveryKey({ passphrase });
      backend.fails = { on, when: 'before' };
      await expect(device.removeOtherDevices({ passphrase })).rejects.toThrow('unreachable');
      backend.fails = undefined;
      const reloaded = open(device.store);
      await reloaded.unlock({ passphrase });
      const { generation } = await reloaded.format();
      const before = on === 'endOthers' || on === 'get';
      expect(generation).toBe(before ? 1 : 2);
      expect(await backend.labels()).toEqual(before ? ['vault', 'recovery'] : ['vault']);
      if (before) await open().restore(recovery, other);
      else await fails(open().restore(recovery, other), 'bad_code');
    },
  );
});

test('data of another vault is noticed before anything is read or written', async () => {
  const device = await created();
  backend = new MemoryBackend();
  await created();
  const here = open(device.store);
  await here.unlock({ passphrase });
  await fails(here.format(), 'other_vault');
});

describe('whose data it is', () => {
  /** A backend where somebody else is signed in, or the same person on a server set up anew: nobody can tell. */
  const elsewhere = () => {
    backend = new MemoryBackend();
    backend.whose = 'other';
  };
  const unlocked = async (store: MemoryStore) => {
    const device = open(store);
    await device.unlock({ passphrase });
    return device;
  };

  test('the key goes nowhere but where the vault was made, and leaves nothing there', async () => {
    const { store } = await created();
    elsewhere();
    const here = await unlocked(store);
    await fails(here.format(), 'other_vault');
    await fails(here.createDeviceCode({ passphrase }), 'other_vault');
    await fails(here.createRecoveryKey({ passphrase }), 'other_vault');
    await fails(here.removeOtherDevices({ passphrase }), 'other_vault');
    expect(await backend.labels()).toEqual([]);
    expect(backend.othersEnded).toBe(0);
    // So the other person can still begin.
    await created();
    // What lies on the device is still the first one's.
    expect(await here.localFormat()).toBeDefined();
  });

  test('an open vault notices that somebody else has signed in', async () => {
    const device = await created();
    await device.format();
    backend.whose = 'other';
    backend.signedIn = 'second';
    await fails(device.format(), 'other_vault');
    backend.whose = 'mine';
    backend.signedIn = 'third';
    await device.format();
  });

  test('a device that has joined, or restored, is bound as well', async () => {
    const first = await created();
    const joined = open();
    await joined.join((await first.createDeviceCode({ passphrase })).code, other);
    const restored = open();
    await restored.restore(await first.createRecoveryKey({ passphrase }), other);
    elsewhere();
    for (const { store } of [joined, restored]) {
      const here = open(store);
      await here.unlock({ passphrase: other });
      await fails(here.format(), 'other_vault');
    }
  });

  test('it stays bound whatever changes on the device', async () => {
    const device = await created();
    await device.changePassphrase({ passphrase }, passphrase);
    await device.addPasskey({ passphrase }, 'synthetic');
    await device.removePasskey();
    await device.removeOtherDevices({ passphrase });
    elsewhere();
    await fails((await unlocked(device.store)).format(), 'other_vault');
  });

  test('a vault from before is bound where it is used next', async () => {
    const { store } = await created();
    const [place, kept] = [...store.entries][0] as [string, Record<string, unknown>];
    const { space: _, ...older } = kept;
    store.entries.set(place, older);
    await (await unlocked(store)).format();
    expect(store.entries.get(place)).toMatchObject({ space: 'mine' });
    elsewhere();
    await fails((await unlocked(store)).format(), 'other_vault');
  });

  test('the person can move it to a new, empty backend', async () => {
    const { store } = await created();
    elsewhere();
    const here = await unlocked(store);
    await fails(here.moveHere({ passphrase: other }), 'wrong_passphrase');
    await fails(here.format(), 'other_vault');
    await here.moveHere({ passphrase });
    await here.format();
    expect(await backend.labels()).toEqual(['vault']);
    await (await unlocked(store)).format();
  });

  test('but not to where there is data already, or another vault', async () => {
    const { store } = await created();
    elsewhere();
    backend.stored = true;
    const here = await unlocked(store);
    await fails(here.moveHere({ passphrase }), 'other_vault');
    backend.stored = false;
    await created();
    await fails(here.moveHere({ passphrase }), 'other_vault');
    await fails(here.format(), 'other_vault');
  });
});
