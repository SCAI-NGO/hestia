// SPDX-License-Identifier: Apache-2.0
import { describe, expect, test } from 'bun:test';
import {
  Frame,
  fromBase64Url,
  linkPrologue,
  pack,
  packRelay,
  readEnrolmentCode,
  readLinkCode,
  unpack,
  unpackRelay,
  writeEnrolmentCode,
  writeLinkCode,
} from './link.ts';

const random = (length: number) => crypto.getRandomValues(new Uint8Array(length));

describe('frames', () => {
  test.each([
    [0, 512],
    [505, 512],
    [506, 1024],
    [40_000, 65_519],
    [65_512, 65_519],
  ])('%i bytes of content travel as %i', (content, length) => {
    expect(pack(Frame.DATA, 1, new Uint8Array(content))).toHaveLength(length);
  });

  test('more than fits is refused', () => {
    expect(() => pack(Frame.DATA, 1, new Uint8Array(65_513))).toThrow(RangeError);
  });

  test('come out as they went in', () => {
    const payload = random(1000);
    // As in life: a view into something larger.
    const larger = new Uint8Array(4000);
    larger.set(pack(Frame.HEAD, 4_000_000_000, payload), 100);
    expect(unpack(larger.subarray(100, 100 + 1024))).toEqual({
      type: Frame.HEAD,
      stream: 4_000_000_000,
      payload,
    });
  });

  test('that nobody made with pack are refused', () => {
    const tooLong = pack(Frame.DATA, 1, new Uint8Array(10));
    tooLong[0] = 255;
    const unknown = pack(Frame.DATA, 1, new Uint8Array(10));
    unknown[2] = 99;
    for (const plain of [new Uint8Array(6), tooLong, unknown])
      expect(() => unpack(plain)).toThrow();
  });
});

describe('the code for an app', () => {
  const secret = { homeId: random(16), linkId: random(16), key: random(32) };

  test('survives copying', () => {
    const code = writeLinkCode(secret);
    expect(readLinkCode(code)).toEqual(secret);
    expect(readLinkCode(`  ${code.slice(0, 30)}\r\n ${code.slice(30)} \n`)).toEqual(secret);
  });

  test('is told apart from the one for the program at home', () => {
    const enrolment = { server: 'https://hestia.example', secret: 'made-up' };
    const code = writeEnrolmentCode(enrolment);
    expect(readEnrolmentCode(`${code}\n`)).toEqual(enrolment);
    expect(readLinkCode(code)).toBe('enrolment_code');
    expect(readEnrolmentCode(writeLinkCode(secret))).toBeNull();
  });

  test.each([
    '',
    'hello',
    'hestia-link:1.',
    'hestia-link:1.AAAA',
    'hestia-link:2.AAAA',
    'hestia-link:1.ä',
  ])('is not %p', (code) => {
    expect(readLinkCode(code)).toBeNull();
  });

  test.each(['hestia-home:1.AAAA', 'hestia-home:1.e30'])('nor is this one for home: %p', (code) => {
    expect(readEnrolmentCode(code)).toBeNull();
  });
});

test('base64url of an impossible length is no value', () => {
  expect(fromBase64Url('AAAAA')).toBeNull();
});

test('the prologue differs by home and by link', () => {
  const [a, b] = [new Uint8Array(16).fill(1), new Uint8Array(16).fill(2)];
  expect(linkPrologue(a, b)).not.toEqual(linkPrologue(b, a));
  expect(linkPrologue(a, b)).toHaveLength(13 + 32);
});

test('what the relay adds comes off again', () => {
  const content = random(20);
  expect(unpackRelay(packRelay(2, 7, content))).toEqual({ kind: 2, connection: 7, content });
  expect(() => unpackRelay(new Uint8Array(4))).toThrow();
});
