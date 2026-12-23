// SPDX-License-Identifier: Apache-2.0
import { afterEach, beforeEach, expect, jest, mock, setSystemTime, spyOn, test } from 'bun:test';
import { decode } from 'hestia-core/src/oauth/testing.ts';
import { endGrant } from 'hestia-core/src/oauth/tokens.ts';
import { cookieFrom, TestServer } from 'hestia-core/src/testing.ts';
import { Device, item } from './device.ts';

const path = '/api/v1/events';

let core: TestServer;
let cookie: string;
let device: Device;
let heard: number;
let stop: () => void;
const listener = () => {
  heard++;
};
let visibilityState: string;

beforeEach(async () => {
  core = new TestServer();
  setSystemTime(new Date(core.time));
  cookie = cookieFrom(await core.setUp());
  device = await Device.connect(core, cookie);
  heard = 0;
  stop = () => {};
  visibilityState = 'visible';
  const document = new EventTarget();
  Object.defineProperty(document, 'visibilityState', { get: () => visibilityState });
  Object.assign(globalThis, { document });
});
afterEach(() => {
  mock.restore();
  stop();
  jest.useRealTimers();
  setSystemTime();
  core.stop();
  Reflect.deleteProperty(globalThis, 'document');
});

/** Everything that is already on its way arrives. With fake timers nothing else moves. */
async function settle() {
  for (let i = 0; i < 200; i++) await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  for (let i = 0; i < 200; i++) await Promise.resolve();
}
async function until(what: () => boolean) {
  for (let i = 0; i < 200 && !what(); i++) await settle();
  expect(what()).toBe(true);
}
const pass = async (ms: number) => {
  core.time += ms;
  jest.advanceTimersByTime(ms);
  await settle();
};
const freeze = () => jest.useFakeTimers({ now: core.time });

test('two clients: a write of one calls the listener of the other', async () => {
  stop = device.hestia.onChange(listener);
  await until(() => heard === 1);
  const other = await Device.connect(core, cookie);
  await other.raw.records.write([item(1)]);
  await until(() => heard === 2);
  expect(device.count(path)).toBe(1);
});

test('the line stays out of the browser’s cache, where a second tab would wait for its end', async () => {
  stop = device.hestia.onChange(listener);
  await until(() => heard === 1);
  expect(device.calls.find((call) => call.path === path)?.init.cache).toBe('no-store');
});

test('events that arrive in pieces count once each', async () => {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  device.intercept = (call) =>
    call.path === path
      ? new Response(readable, { headers: { 'Content-Type': 'text/event-stream' } })
      : undefined;
  stop = device.hestia.onChange(listener);
  const send = async (text: string) => {
    await writer.write(new TextEncoder().encode(text));
    await settle();
  };
  await send('data: {"ep');
  expect(heard).toBe(0);
  await send('och":"a","seq":1}\n');
  expect(heard).toBe(0);
  await send('\n:\n\nda');
  expect(heard).toBe(1);
  await send('ta: {}\n\n');
  await until(() => heard === 2);
  await send(':\n\n');
  expect(heard).toBe(2);
});

test('a silent connection is replaced after 60 seconds', async () => {
  freeze();
  stop = device.hestia.onChange(listener);
  await until(() => heard === 1);
  await pass(50_000);
  core.signals.tick();
  await settle();
  await pass(59_000);
  expect(device.count(path)).toBe(1);
  await pass(1000);
  await pass(1500);
  await until(() => device.count(path) === 2);
  await until(() => heard === 2);
});

test('without a server it tries again, less and less often', async () => {
  freeze();
  device.intercept = (call) => {
    if (call.path === path) throw new TypeError('Failed to fetch');
    return undefined;
  };
  stop = device.hestia.onChange(listener);
  await until(() => device.count(path) === 1);
  for (let second = 0; second < 60; second++) await pass(1000);
  const first = device.count(path);
  expect(first).toBeGreaterThan(4);
  expect(first).toBeLessThan(9);
  // At most five minutes and a half apart, for as long as it takes.
  for (let n = 0; n < 4; n++) {
    const before = device.count(path);
    await pass(331_000);
    await until(() => device.count(path) > before);
  }
  // Back in the network: at once.
  device.intercept = () => undefined;
  globalThis.dispatchEvent(new Event('online'));
  await until(() => heard > 0 && core.signals.size === 1);
});

test('coming back to the page calls the listener, and replaces a line that has gone quiet', async () => {
  freeze();
  stop = device.hestia.onChange(listener);
  await until(() => heard === 1);
  visibilityState = 'hidden';
  document.dispatchEvent(new Event('visibilitychange'));
  await settle();
  expect(heard).toBe(1);
  visibilityState = 'visible';
  document.dispatchEvent(new Event('visibilitychange'));
  await until(() => heard === 2);
  expect(device.count(path)).toBe(1);
  // A device that slept: its clock moved on, its timers did not.
  core.time += 40_000;
  jest.setSystemTime(core.time);
  document.dispatchEvent(new Event('visibilitychange'));
  await settle();
  await pass(1);
  await until(() => device.count(path) === 2);
});

test('after stop() nothing is called and nothing reconnects', async () => {
  freeze();
  stop = device.hestia.onChange(listener);
  await until(() => heard === 1);
  stop();
  await until(() => core.signals.size === 0);
  await device.raw.records.write([item(1)]);
  document.dispatchEvent(new Event('visibilitychange'));
  globalThis.dispatchEvent(new Event('online'));
  await pass(600_000);
  expect(heard).toBe(1);
  expect(device.count(path)).toBe(1);
});

test('a token that ends is renewed for the next connection', async () => {
  freeze();
  stop = device.hestia.onChange(listener);
  await until(() => heard === 1);
  for (let n = 0; n < 30; n++) {
    await pass(20_000);
    core.signals.tick();
  }
  await settle();
  await pass(2000);
  await until(() => core.signals.size === 1 && heard === 2);
  expect(device.count('/oauth/token')).toBe(1);
});

test('an ended access is told once more, and stops the attempts', async () => {
  freeze();
  stop = device.hestia.onChange(listener);
  await until(() => heard === 1);
  const { accessToken } = [...device.store.entries.values()][0] as { accessToken: string };
  endGrant(core.control, String(decode(accessToken).grant), Math.floor(core.time / 1000));
  core.signals.tick();
  await settle();
  await pass(2000);
  await until(() => device.count('/oauth/token') === 1);
  const attempts = device.calls.length;
  // So that the app asks, and learns that it is signed out.
  expect(heard).toBe(2);
  await pass(3_600_000);
  expect(heard).toBe(2);
  expect(device.calls.length).toBe(attempts);
  expect(await device.hestia.signedIn()).toBe(false);
});

test('a listener that fails does not end the line', async () => {
  const report = spyOn(globalThis, 'reportError').mockImplementation(() => {});
  stop = device.hestia.onChange(() => {
    heard++;
    throw new Error('synthetic');
  });
  await until(() => heard === 1);
  await device.raw.records.write([item(1)]);
  await until(() => heard === 2);
  expect(report).toHaveBeenCalledTimes(2);
});
