// SPDX-License-Identifier: Apache-2.0
import { expect, test } from 'bun:test';
import { Frame, type FrameType, linkLimits, pack } from './link.ts';
import { Mux, type SealedChannel, type StreamHandler } from './mux.ts';

const open: SealedChannel = { seal: (plain) => plain, open: (sealed) => sealed, free() {} };
const settle = () => new Promise((resolve) => setTimeout(resolve, 1));

/** Two sides, joined by a line that keeps what passes. */
function joined() {
  const passed: number[] = [];
  let ended = 0;
  const onEnd = () => void ended++;
  const sides: [Mux, Mux] = [
    new Mux({ channel: open, onEnd, send: (m) => (passed.push(m.length), sides[1].receive(m)) }),
    new Mux({ channel: open, onEnd, send: (m) => sides[0].receive(m) }),
  ];
  return { sides, passed, ended: () => ended };
}

/** Keeps what comes, and takes it only when told to. */
class Keeper implements StreamHandler {
  readonly frames: [FrameType, Uint8Array][] = [];
  isLost = false;
  frame(type: FrameType, payload: Uint8Array) {
    this.frames.push([type, payload.slice()]);
  }
  lost() {
    this.isLost = true;
  }
  get bytes() {
    return this.frames.reduce((sum, [, payload]) => sum + payload.length, 0);
  }
}

test('content arrives whole and in order, and a slow reader holds it back', async () => {
  const { sides } = joined();
  const reader = new Keeper();
  sides[0].add(1, new Keeper());
  sides[1].add(1, reader);
  const content = crypto.getRandomValues(new Uint8Array(60_000)).toHex().repeat(8);
  const bytes = new TextEncoder().encode(content);
  let sent = false;
  const sending = sides[0].data(Frame.DATA, 1, bytes).then((all) => {
    sent = all;
  });
  await settle();
  expect(sent).toBe(false);
  expect(reader.bytes).toBeLessThanOrEqual(linkLimits.streamCredit);

  let text = '';
  while (!sent || reader.frames.length > 0) {
    const [, payload] = reader.frames.shift() ?? [];
    if (payload) {
      text += new TextDecoder().decode(payload);
      sides[1].took(1, payload.length);
    }
    await Promise.resolve();
  }
  await sending;
  expect(text).toBe(content);
});

test('readers that stop do not hold up another stream', async () => {
  const { sides } = joined();
  for (let stream = 1; stream <= 20; stream++) {
    sides[0].add(stream, new Keeper());
    sides[1].add(stream, new Keeper());
    void sides[0].data(Frame.DATA, stream, new Uint8Array(1_000_000));
  }
  await settle();
  const reader = new Keeper();
  sides[0].add(99, new Keeper());
  sides[1].add(99, reader);
  expect(await sides[0].data(Frame.DATA, 99, new Uint8Array(1000))).toBe(true);
  expect(reader.bytes).toBe(1000);
});

test('without word of arrival, no more than the credit of the connection is on its way', async () => {
  let onTheWay = 0;
  const mux = new Mux({ channel: open, onEnd() {}, send: (m) => void (onTheWay += m.length) });
  for (let stream = 1; stream <= 20; stream++) {
    mux.add(stream, new Keeper());
    void mux.data(Frame.DATA, stream, new Uint8Array(200_000));
  }
  await settle();
  expect(onTheWay).toBeGreaterThan(linkLimits.connectionCredit / 2);
  expect(onTheWay).toBeLessThanOrEqual(linkLimits.connectionCredit);
});

test('a stream that is dropped stops sending', async () => {
  const { sides } = joined();
  sides[0].add(1, new Keeper());
  sides[1].add(1, new Keeper());
  const sending = sides[0].data(Frame.DATA, 1, new Uint8Array(1_000_000));
  sides[0].drop(1);
  expect(await sending).toBe(false);
});

test('an empty content is one frame, and a prefix says which frame is the last', async () => {
  const { sides } = joined();
  const reader = new Keeper();
  sides[0].add(1, new Keeper());
  sides[1].add(1, reader);
  await sides[0].data(Frame.WS_DATA, 1, new Uint8Array(), (last) => (last ? 2 : 0));
  await sides[0].data(Frame.WS_DATA, 1, new Uint8Array(100_000), (last) => (last ? 2 : 0));
  expect(reader.frames.map(([, payload]) => [payload[0], payload.length])).toEqual([
    [2, 1],
    [0, 65_512],
    [2, 34_490],
  ]);
});

test.each([
  ['something that is no frame', () => new Uint8Array(3)],
  ['more credit than there is', () => pack(Frame.CREDIT, 0, Uint8Array.of(0, 0, 1, 0))],
  ['a credit without a number', () => pack(Frame.CREDIT, 0, new Uint8Array())],
])('%s ends the connection, once', (_, message) => {
  const { sides, ended } = joined();
  const handler = new Keeper();
  sides[1].add(1, handler);
  sides[1].receive(message());
  sides[1].receive(message());
  expect(sides[1].ended).toBe(true);
  expect(handler.isLost).toBe(true);
  expect(ended()).toBe(1);
});

test('a sender that ignores the credit is cut off', () => {
  const { sides } = joined();
  sides[1].add(1, new Keeper());
  for (let n = 0; n < 6; n++) sides[1].receive(pack(Frame.DATA, 1, new Uint8Array(60_000)));
  expect(sides[1].ended).toBe(true);
});
