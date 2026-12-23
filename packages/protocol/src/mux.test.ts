// SPDX-License-Identifier: Apache-2.0
import { expect, test } from 'bun:test';
import { Frame, type FrameType, linkLimits, pack } from './link.ts';
import { Mux, type SealedChannel, type StreamHandler } from './mux.ts';

const open: SealedChannel = { seal: (plain) => plain, open: (sealed) => sealed, free() {} };
const settle = () => new Promise((resolve) => setTimeout(resolve, 1));

/** Two sides, joined by a line. */
function joined() {
  let ended = 0;
  const onEnd = () => void ended++;
  const sides: [Mux, Mux] = [
    new Mux({ channel: open, onEnd, send: (m) => sides[1].receive(m) }),
    new Mux({ channel: open, onEnd, send: (m) => sides[0].receive(m) }),
  ];
  return { sides, ended: () => ended };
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
  const send = (message: Uint8Array) => {
    onTheWay += message.length;
  };
  const mux = new Mux({ channel: open, onEnd() {}, send });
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

// As with an encryption that runs in a worker: the answers come later, in the order of the calls.
function later(): SealedChannel & { freed: number } {
  const wait = (bytes: Uint8Array) => settle().then(() => bytes);
  return {
    freed: 0,
    seal: wait,
    open: async (sealed) => {
      if (sealed.length === 0) throw new Error('forged');
      return wait(sealed);
    },
    free() {
      this.freed++;
    },
  };
}

test('an encryption that answers later keeps content whole and in order', async () => {
  const sides: [Mux, Mux] = [
    new Mux({ channel: later(), onEnd() {}, send: (m) => sides[1].receive(m) }),
    new Mux({ channel: later(), onEnd() {}, send: (m) => sides[0].receive(m) }),
  ];
  const reader = new Keeper();
  sides[0].add(1, new Keeper());
  sides[1].add(1, reader);
  const content = crypto.getRandomValues(new Uint8Array(60_000));
  await sides[0].data(Frame.DATA, 1, content);
  sides[0].post(Frame.END, 1);
  while (reader.frames.at(-1)?.[0] !== Frame.END) await settle();
  const came = Buffer.concat(reader.frames.map(([, payload]) => payload));
  expect(came.equals(content)).toBe(true);
});

test('what had come before the line broke is still read, and then it is lost', async () => {
  const channel = later();
  let ended = 0;
  const mux = new Mux({ channel, onEnd: () => void ended++, send() {} });
  const reader = new Keeper();
  mux.add(1, reader);
  mux.receive(pack(Frame.DATA, 1, Uint8Array.of(1)));
  mux.receive(pack(Frame.END, 1, new Uint8Array()));
  mux.closed();
  expect([reader.frames.length, reader.isLost, ended]).toEqual([0, false, 0]);
  while (ended === 0) await settle();
  expect(reader.frames.map(([type]) => type)).toEqual([Frame.DATA, Frame.END]);
  expect([reader.isLost, ended, channel.freed]).toEqual([true, 1, 1]);
  new Mux({ channel: open, onEnd: () => void ended++, send() {} }).closed();
  expect(ended).toBe(2);
});

test('a forged message ends it later too, and nothing is read or sent after the end', async () => {
  const channel = later();
  const sent: Uint8Array[] = [];
  const mux = new Mux({ channel, onEnd() {}, send: (m) => void sent.push(m) });
  const reader = new Keeper();
  mux.add(1, reader);
  mux.receive(new Uint8Array());
  await settle();
  expect([mux.ended, reader.isLost, channel.freed]).toEqual([true, true, 1]);

  const other = new Mux({ channel: later(), onEnd() {}, send: (m) => void sent.push(m) });
  const second = new Keeper();
  other.add(1, second);
  other.receive(pack(Frame.DATA, 1, Uint8Array.of(1)));
  other.post(Frame.END, 1);
  other.end();
  await settle();
  await settle();
  expect([second.frames, sent]).toEqual([[], []]);
});

test('whoever joins after the end hears that it is over, but not before it has joined', async () => {
  const mux = new Mux({ channel: open, onEnd() {}, send() {} });
  mux.end();
  const late = new Keeper();
  mux.add(1, late);
  expect([late.isLost, mux.size]).toEqual([false, 0]);
  await Promise.resolve();
  expect(late.isLost).toBe(true);
});

test('a relay cannot pile up messages while the encryption is busy', async () => {
  const busy = () => ({ ...later(), open: () => new Promise<Uint8Array>(() => {}) });
  const long = new Mux({ channel: busy(), onEnd() {}, send() {} });
  long.receive(new Uint8Array(65_536));
  expect(long.ended).toBe(true);

  const many = new Mux({ channel: busy(), onEnd() {}, send() {} });
  // As much as an honest side may send without being asked for more.
  for (let i = 0; i < linkLimits.connectionCredit / 65_535; i++) {
    many.receive(new Uint8Array(65_535));
  }
  expect(many.ended).toBe(false);
  for (let i = 0; i < 100; i++) many.receive(new Uint8Array(65_535));
  expect(many.ended).toBe(true);
});
