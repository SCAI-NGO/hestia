// SPDX-License-Identifier: Apache-2.0
import { afterEach, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { type Channel, type Handshake, loadNoise } from 'hestia-noise';
import type { SealedChannel } from 'hestia-protocol';
import { inWorker, onPage } from '../src/link/noise.ts';

const [key, prologue] = [new Uint8Array(randomBytes(32)), new Uint8Array(randomBytes(20))];
const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);
const bytes = (text: string) => new TextEncoder().encode(text);

let workers: Worker[] = [];
function start(source: URL | string = new URL('./worker.ts', import.meta.url)): Worker {
  const worker = new Worker(source);
  workers.push(worker);
  return worker;
}
const script = (code: string) => URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
afterEach(() => {
  for (const worker of workers) worker.terminate();
  workers = [];
});

async function home(hello: Uint8Array): Promise<[Handshake, Uint8Array]> {
  const responder = (await loadNoise()).responder(key, prologue);
  responder.read(hello);
  return [responder, responder.write()];
}
async function joined(worker: Worker): Promise<[SealedChannel, Channel]> {
  const shake = await inWorker(() => worker, 2000);
  const [responder, answer] = await home(await shake.greet(key, prologue));
  const channel = await shake.answered(answer);
  if (!channel) throw new Error('refused');
  return [channel, responder.finish()];
}

test('both ways through the worker, in the order of the calls', async () => {
  const [here, there] = await joined(start());
  const words = Array.from({ length: 200 }, (_, n) => `word ${n}`);
  const sealed = await Promise.all(words.map((word) => here.seal(bytes(word))));
  expect(sealed.map((one) => text(there.open(one)))).toEqual(words);
  const opened = await Promise.all(words.map((word) => here.open(there.seal(bytes(word)))));
  expect(opened.map(text)).toEqual(words);
  // The caller's key is still its own, for the next try.
  expect(key.length).toBe(32);
});

test('only the message itself goes to the worker, not what lies beside it', async () => {
  const [here, there] = await joined(start());
  const whole = bytes('secret message');
  expect(text(there.open(await here.seal(whole.subarray(7))))).toBe('message');
  expect(text(whole)).toBe('secret message');
});

test('two lines share a worker, which has other work too', async () => {
  const worker = start();
  const [[one, homeOne], [two, homeTwo]] = await Promise.all([joined(worker), joined(worker)]);
  const heard = new Promise((resolve) => {
    worker.onmessage = ({ data }) => resolve(data);
  });
  worker.postMessage('hello');
  expect(await heard).toBe('hello yourself');
  one.free();
  expect(text(homeTwo.open(await two.seal(bytes('two'))))).toBe('two');
  await expect(one.seal(bytes('one'))).rejects.toThrow();
  homeOne.free();
});

test.each(['page', 'worker'])(
  'another key is told apart from a fault, on the %s',
  async (where) => {
    const begin = () => (where === 'page' ? onPage() : inWorker(() => start(), 2000));
    const [shake, other] = [await begin(), await begin()];
    await shake.greet(key, prologue);
    const [, answer] = await home(await other.greet(key, prologue));
    expect(await shake.answered(answer)).toBeUndefined();
  },
);

test('a changed or repeated message ends the channel', async () => {
  const [here, there] = await joined(start());
  const sealed = there.seal(bytes('once'));
  expect(text(await here.open(sealed.slice()))).toBe('once');
  const [again, after] = await Promise.allSettled([
    here.open(sealed),
    here.open(there.seal(bytes('twice'))),
  ]);
  expect([again.status, after.status]).toEqual(['rejected', 'rejected']);
});

test('a worker that is broken, silent or gone says so', async () => {
  const begin = (worker: Worker, patience = 200) => inWorker(() => worker, patience);
  await expect(begin(start(script('throw new Error("synthetic")')), 5000)).rejects.toThrow(
    'worker',
  );
  await expect(begin(start(script('onmessage = () => {}')))).rejects.toThrow('serveNoise');
  const missing = () => Promise.reject(new Error('no worker today'));
  await expect(inWorker(missing, 200)).rejects.toMatchObject({
    code: 'unreachable',
    cause: new Error('no worker today'),
  });

  const worker = start();
  const shake = await inWorker(() => worker, 200);
  const [, answer] = await home(await shake.greet(key, prologue));
  const channel = await shake.answered(answer);
  worker.terminate();
  await expect(channel?.seal(bytes('anybody?'))).rejects.toThrow('worker');
});

test('a worker that could not load the encryption once does so the next time', async () => {
  const worker = start(new URL('./worker-fails-once.ts', import.meta.url));
  await expect(inWorker(() => worker, 2000)).rejects.toThrow('out of memory');
  expect(await inWorker(() => worker, 2000)).toBeDefined();
});
