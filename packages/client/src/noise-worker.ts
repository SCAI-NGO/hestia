// SPDX-License-Identifier: Apache-2.0

// Runs in a worker that the app starts, so that the page can do without WebAssembly. The keys of a connection are made
// here and never leave. The worker needs no network: it is given messages and gives them back.
import type { Handshake } from 'hestia-noise';
import { load } from 'hestia-noise/load';

/** What the page sends to the worker, once per connection. Everything else goes through the port. */
export interface NoiseLine {
  readonly hestiaNoise: MessagePort;
}
export type NoiseAsk =
  /** Before there is a line, so that nobody at its other end waits for it. */
  | readonly ['load']
  | readonly ['start', key: Uint8Array, prologue: Uint8Array]
  | readonly ['answer' | 'seal' | 'open', message: Uint8Array]
  | readonly ['free'];
/** One for each question but `free`, in their order. After `failed` there is no other. */
export type NoiseAnswer = Uint8Array | boolean | { readonly failed: string };

/**
 * Lets this worker do the encryption for home links. Call it at once when the worker starts, not after an `await`, or
 * the first message is missed. The worker may have other work: messages that are not for this are left alone.
 */
export function serveNoise(scope: EventTarget = globalThis as unknown as EventTarget): void {
  scope.addEventListener('message', (event) => {
    const { data } = event as MessageEvent<Partial<NoiseLine> | null>;
    if (data?.hestiaNoise instanceof MessagePort) serve(data.hestiaNoise);
  });
}

let loading: ReturnType<typeof load> | undefined;
/** A try that failed, such as for lack of memory, is not the last one. */
function loaded(): ReturnType<typeof load> {
  loading ??= load().catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

function serve(port: MessagePort): void {
  let handshake: Handshake | undefined;
  let channel: ReturnType<Handshake['finish']> | undefined;
  let failed: string | undefined;
  const free = () => {
    handshake?.free();
    channel?.free();
    handshake = channel = undefined;
  };

  const reply = async (ask: NoiseAsk): Promise<NoiseAnswer> => {
    if (ask[0] === 'load') {
      await loaded();
      return true;
    }
    if (ask[0] === 'start') {
      handshake = (await loaded()).initiator(ask[1], ask[2]);
      return handshake.write();
    }
    if (ask[0] === 'answer' && handshake) {
      try {
        handshake.read(ask[1]);
      } catch {
        return false;
      }
      const done = handshake;
      handshake = undefined;
      channel = done.finish();
      return true;
    }
    if (ask[0] === 'seal' && channel) return channel.seal(ask[1]);
    if (ask[0] === 'open' && channel) return channel.open(ask[1]);
    throw new Error('Not now');
  };

  // One after the other, since the first one waits for the module.
  let queue = Promise.resolve();
  port.onmessage = ({ data: ask }: MessageEvent<NoiseAsk>) => {
    queue = queue.then(async () => {
      if (ask[0] === 'free') {
        free();
        port.close();
        return;
      }
      try {
        if (failed !== undefined) throw new Error(failed);
        const answer = await reply(ask);
        port.postMessage(answer, answer instanceof Uint8Array ? [answer.buffer] : []);
      } catch (error) {
        failed = error instanceof Error ? error.message : String(error);
        free();
        port.postMessage({ failed });
      }
    });
  };
}
