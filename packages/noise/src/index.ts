// SPDX-License-Identifier: Apache-2.0

/** `NNpsk0`: both sides prove that they have the key, and each connection has fresh X25519 keys on top. */
export const handshakeName = 'Noise_NNpsk0_25519_ChaChaPoly_SHA256';

/** What fits into one message, in bytes: Noise allows 65,535, of which 16 prove that nothing was changed. */
export const maxPlain = 65_519;

/** A handshake is two messages: the initiator writes and reads, the responder reads and writes. */
export interface Handshake {
  write(): Uint8Array;
  /** Throws if the other side has another key or another prologue. */
  read(message: Uint8Array): void;
  /** Throws before the handshake is over. */
  finish(): Channel;
  free(): void;
}

/** Both directions count their messages: one that is changed, repeated, lost or out of order makes `open` throw. */
export interface Channel {
  seal(plain: Uint8Array): Uint8Array;
  open(sealed: Uint8Array): Uint8Array;
  /** Releases the memory, which WebAssembly does not do soon by itself. */
  free(): void;
}

export interface Noise {
  initiator(key: Uint8Array, prologue: Uint8Array): Handshake;
  responder(key: Uint8Array, prologue: Uint8Array): Handshake;
}

let loading: Promise<Noise> | undefined;

/** Compiles the module at the first call. A page with a Content Security Policy must allow `'wasm-unsafe-eval'`. */
export function loadNoise(): Promise<Noise> {
  loading ??= load().catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

async function load(): Promise<Noise> {
  // Only here, so that an app without a home link never loads them.
  const [{ wasm }, { default: init, Handshake: Snow }] = await Promise.all([
    import('./module.ts'),
    import('./bindings.js'),
  ]);
  await init({ module_or_path: Uint8Array.from(atob(wasm), (char) => char.charCodeAt(0)) });

  const start = (initiator: boolean, key: Uint8Array, prologue: Uint8Array): Handshake => {
    const snow = new Snow(initiator, key, prologue);
    return {
      write: () => snow.write(new Uint8Array()),
      read: (message) => void snow.read(message),
      free: () => snow.free(),
      finish() {
        const transport = snow.into_transport();
        return {
          seal: (plain) => transport.write(plain),
          open: (sealed) => transport.read(sealed),
          free: () => transport.free(),
        };
      },
    };
  };
  return {
    initiator: (key, prologue) => start(true, key, prologue),
    responder: (key, prologue) => start(false, key, prologue),
  };
}
