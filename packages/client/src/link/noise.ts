// SPDX-License-Identifier: Apache-2.0
import type { Handshake } from 'hestia-noise';
import type { SealedChannel } from 'hestia-protocol';
import { HestiaError } from '../http.ts';
import type { NoiseAnswer, NoiseAsk, NoiseLine } from '../noise-worker.ts';

/** The encryption of one connection, ready to begin. */
export interface Shake {
  /** What the home gets first. */
  greet(key: Uint8Array, prologue: Uint8Array): Promise<Uint8Array>;
  /** Reads what the home says to it. Undefined if the home has another key. */
  answered(message: Uint8Array): Promise<SealedChannel | undefined>;
  /** If nothing came of it. Later the channel is released instead. */
  free(): void;
}

export async function onPage(): Promise<Shake> {
  const { loadNoise } = await import('hestia-noise');
  const noise = await loadNoise();
  let handshake: Handshake | undefined;
  return {
    async greet(key, prologue) {
      handshake = noise.initiator(key, prologue);
      return handshake.write();
    },
    async answered(message) {
      try {
        handshake?.read(message);
      } catch {
        return undefined;
      }
      const done = handshake;
      handshake = undefined;
      return done?.finish();
    },
    free() {
      handshake?.free();
      handshake = undefined;
    },
  };
}

const fault = (message: string, cause?: unknown) =>
  Object.assign(new HestiaError('unreachable', message), { cause });

/**
 * The same in a worker of the app. A port of its own for each connection keeps the messages in order and apart from
 * those of other connections and of the app. `patience` in milliseconds: nobody says when a worker is gone.
 */
export async function inWorker(
  worker: () => Worker | Promise<Worker>,
  patience: number,
): Promise<Shake> {
  const to = await (async () => worker())().catch((error) => {
    throw fault('The app has no worker for the home link.', error);
  });
  const { port1: port, port2: its } = new MessageChannel();
  const waiting: {
    resolve: (answer: Uint8Array | boolean) => void;
    reject: (reason: Error) => void;
  }[] = [];
  let gone: Error | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const end = (reason: Error) => {
    if (gone) return;
    gone = reason;
    clearTimeout(timer);
    to.removeEventListener('error', broken);
    port.postMessage(['free'] satisfies NoiseAsk);
    port.close();
    for (const { reject } of waiting.splice(0)) reject(reason);
  };
  const broken = () => end(fault('The worker for the home link had a fault while it started.'));
  const watch = () => {
    clearTimeout(timer);
    if (waiting.length === 0) return;
    timer = setTimeout(
      () => end(fault('The worker for the home link does not answer. Does it call serveNoise?')),
      patience,
    );
  };
  const ask = (question: NoiseAsk) =>
    new Promise<Uint8Array | boolean>((resolve, reject) => {
      if (gone) return reject(gone);
      waiting.push({ resolve, reject });
      if (waiting.length === 1) watch();
      const parts = question.slice(1) as Uint8Array[];
      port.postMessage(
        question,
        parts.map(({ buffer }) => buffer),
      );
    });
  const bytes = async (question: NoiseAsk) => (await ask(question)) as Uint8Array;

  port.onmessage = ({ data }: MessageEvent<NoiseAnswer>) => {
    // Later on it may be about other work of the worker.
    to.removeEventListener('error', broken);
    if (typeof data === 'object' && 'failed' in data) {
      return end(fault(`The worker for the home link gave up: ${data.failed}`));
    }
    waiting.shift()?.resolve(data);
    watch();
  };
  to.addEventListener('error', broken);
  to.postMessage({ hestiaNoise: its } satisfies NoiseLine, [its]);

  const free = () => end(fault('This connection is over.'));
  await ask(['load']);
  return {
    greet: (key, prologue) => bytes(['start', key.slice(), prologue.slice()]),
    async answered(message) {
      if (!(await ask(['answer', own(message)]))) return undefined;
      return {
        seal: (plain) => bytes(['seal', own(plain)]),
        open: (sealed) => bytes(['open', own(sealed)]),
        free,
      };
    },
    free,
  };
}

/** It is handed over with the memory it lies in, so nothing else may be in there. */
const own = (bytes: Uint8Array): Uint8Array =>
  bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
