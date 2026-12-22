// SPDX-License-Identifier: Apache-2.0
// The same checks in Bun and in browsers: does each library load, agree with snow in both roles, and how fast is it?
// @ts-nocheck throwaway code over four differently typed libraries
import NoiseC from 'noise-c.wasm';
import Holepunch from 'noise-handshake';
import HolepunchCipher from 'noise-handshake/cipher';
import * as salty from 'salty-crypto';
import initSnow, { Handshake } from './snow-wasm/pkg/snow_wasm.js';
import { vectors } from './vectors.json';

const none = new Uint8Array();
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const bytes = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (x) => Number.parseInt(x, 16));
const prologue = new TextEncoder().encode('hestia spike');
const throws = (run: () => unknown) => {
  try {
    run();
  } catch {
    return true;
  }
  return false;
};

interface Side {
  write(p: Uint8Array): Uint8Array;
  read(m: Uint8Array): Uint8Array;
  transport(): { seal(p: Uint8Array): Uint8Array; open(m: Uint8Array): Uint8Array };
}
type Make = (initiator: boolean, psk: Uint8Array) => Side;

const snow = (hash: string): Make => (initiator, psk) => {
  const h = new Handshake(`Noise_NNpsk0_25519_ChaChaPoly_${hash}`, initiator, psk, prologue);
  return {
    write: (p) => h.write(p),
    read: (m) => h.read(m),
    transport: () => {
      const t = h.into_transport();
      return { seal: (p) => t.write(p), open: (m) => t.read(m) };
    },
  };
};

const others: Record<string, { hash: string; make: () => Promise<Make> }> = {
  'noise-c.wasm 0.4.0': {
    hash: 'SHA256',
    make: async () => {
      const wasmBinary = globalThis.noiseCBinary; // it looks for its file beside the page, so it gets the bytes
      const n = await new Promise<any>((ok) => NoiseC(wasmBinary ? { wasmBinary } : {}, ok));
      return (initiator, psk) => {
        const h = n.HandshakeState('Noise_NNpsk0_25519_ChaChaPoly_SHA256', initiator ? n.constants.NOISE_ROLE_INITIATOR : n.constants.NOISE_ROLE_RESPONDER);
        h.Initialize(prologue, null, null, psk);
        return {
          write: (p) => h.WriteMessage(p),
          read: (m) => h.ReadMessage(m, true),
          transport: () => {
            const [send, receive] = h.Split();
            return { seal: (p) => send.EncryptWithAd(none, p), open: (m) => receive.DecryptWithAd(none, m) };
          },
        };
      };
    },
  },
  'noise-handshake 4.2.1': {
    hash: 'BLAKE2b',
    make: async () => (initiator, psk) => {
      const h = new Holepunch('NNpsk0', initiator, undefined, { psk });
      h.initialise(prologue);
      return {
        write: (p) => h.send(p),
        read: (m) => h.recv(m),
        transport: () => {
          const send = new HolepunchCipher(h.tx);
          const receive = new HolepunchCipher(h.rx);
          return { seal: (p) => send.encrypt(p), open: (m) => receive.decrypt(m) };
        },
      };
    },
  },
  'salty-crypto 1.0.0-rc.4': {
    hash: 'BLAKE2s',
    make: async () => (initiator, psk) => {
      const h = new salty.Handshake(salty.Noise_25519_ChaChaPoly_BLAKE2s, 'NNpsk0', initiator ? 'initiator' : 'responder', { prologue, preSharedKeys: [psk] });
      let done: any;
      return {
        write(p) {
          const r = h.writeMessage(p);
          done ??= r.finished;
          return r.packet;
        },
        read(m) {
          const r = h.readMessage(m);
          done ??= r.finished;
          return r.message;
        },
        transport: () => ({ seal: (p) => done.send.encrypt(p), open: (m) => done.recv.decrypt(m) }),
      };
    },
  },
};

function talk(a: Make, b: Make) {
  const psk = crypto.getRandomValues(new Uint8Array(32));
  const [i, r] = [a(true, psk), b(false, psk)];
  r.read(i.write(none));
  i.read(r.write(none));
  const [app, home] = [i.transport(), r.transport()];
  for (let n = 0; n < 5; n++) {
    const p = crypto.getRandomValues(new Uint8Array(1000 + n));
    if (hex(home.open(app.seal(p))) !== hex(p) || hex(app.open(home.seal(p))) !== hex(p)) throw new Error('content differs');
  }
  return [app, home] as const;
}

/** Sealing and opening for about 700 ms. */
function speed(make: Make) {
  const [app, home] = talk(make, make);
  const chunk = new Uint8Array(65535 - 16);
  const start = performance.now();
  let n = 0;
  while (performance.now() - start < 700) {
    home.open(app.seal(chunk));
    n += chunk.length;
  }
  return `${(n / 1048576 / ((performance.now() - start) / 1000)).toFixed()} MB/s sealed and opened`;
}

export async function suite(snowBinary?: BufferSource) {
  const results: { name: string; ok: boolean; note: string }[] = [];
  const run = async (name: string, test: () => string | Promise<string>) => {
    try {
      results.push({ name, ok: true, note: await test() });
    } catch (e) {
      results.push({ name, ok: false, note: String((e as Error)?.stack ?? e).slice(0, 300) });
    }
  };
  await initSnow(snowBinary ? { module_or_path: snowBinary } : undefined);

  await run('snow 0.10.3: published test vectors', () => {
    for (const v of vectors) {
      const [i, r] = [true, false].map((init) => new Handshake(v.protocol_name, init, bytes(v.init_psks[0]!), bytes(v.init_prologue), bytes(init ? v.init_ephemeral : v.resp_ephemeral)));
      let ends: any = [i, r];
      v.messages.forEach((m, n) => {
        if (n === 2) ends = ends.map((h: Handshake) => h.into_transport());
        const [from, to] = [ends[n % 2], ends[(n + 1) % 2]];
        const sent = from.write(bytes(m.payload));
        if (hex(sent) !== m.ciphertext) throw new Error(`${v.protocol_name} message ${n} differs`);
        if (hex(to.read(sent)) !== m.payload) throw new Error('not opened');
      });
    }
    return `${vectors.length} vectors, ${vectors.reduce((n, v) => n + v.messages.length, 0)} messages`;
  });

  await run('snow 0.10.3: refuses what it must', () => {
    const [a, b] = [new Uint8Array(32).fill(1), new Uint8Array(32).fill(2)];
    const refused: string[] = [];
    const expect = (what: string, test: () => unknown) => {
      if (!throws(test)) throw new Error(`accepted: ${what}`);
      refused.push(what);
    };
    const make = snow('SHA256');
    expect('wrong key', () => make(false, b).read(make(true, a).write(none)));
    const [app, home] = talk(make, make);
    const first = app.seal(new Uint8Array(10));
    const second = app.seal(new Uint8Array(10));
    expect('reordered', () => home.open(second));
    const bent = first.slice();
    bent[3]! ^= 1;
    expect('altered', () => home.open(bent));
    home.open(first);
    expect('repeated', () => home.open(first));
    home.open(second);
    expect('own message reflected', () => app.open(app.seal(new Uint8Array(10))));
    expect('over 65535 bytes', () => app.seal(new Uint8Array(65536)));
    return refused.join(', ');
  });
  await run('snow 0.10.3: speed', () => speed(snow('SHA256')));

  for (const [name, { hash, make }] of Object.entries(others)) {
    let other: Make;
    await run(`${name}: loads`, async () => {
      other = await make();
      return hash;
    });
    await run(`${name}: agrees with snow, both roles`, () => {
      talk(other, snow(hash));
      talk(snow(hash), other);
      return 'handshake and transport';
    });
    await run(`${name}: refuses a wrong key`, () => {
      talk(other, other); // or a library that never works would pass
      if (!throws(() => other(false, new Uint8Array(32).fill(2)).read(other(true, new Uint8Array(32).fill(1)).write(none)))) throw new Error('accepted');
      return 'refused';
    });
    await run(`${name}: speed`, () => speed(other));
  }
  return results;
}
