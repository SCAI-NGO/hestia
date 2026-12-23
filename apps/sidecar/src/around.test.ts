// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'bun:test';
import type { NetworkInterfaceInfo } from 'node:os';
import { isAroundHere, lookUpFromHere } from './around.ts';

const card = (address: string, family: 'IPv4' | 'IPv6') =>
  ({ address, family }) as NetworkInterfaceInfo;
const cards = () => ({
  lo: [card('127.0.0.1', 'IPv4'), card('::1', 'IPv6')],
  eth0: [
    card('192.168.1.5', 'IPv4'),
    card('fe80::1', 'IPv6'),
    card('2a02:8388:1:4200:1234::5', 'IPv6'),
  ],
  wan: [card('81.2.69.142', 'IPv4')],
});

test.each([
  // At home every device has an address of the internet, and the router keeps strangers away. Not us.
  ['another device at home', '2a02:8388:1:4200:9::9'],
  ['one in another part of the home', '2a02:8388:1:42ff::1'],
  ['this computer', '81.2.69.142'],
  ['the home network', '192.168.1.1'],
  ['what is no address', 'nonsense'],
])('%s is refused', (_, ip) => expect(isAroundHere(ip, cards)).toBe(true));

test.each(['2a02:8388:1:4300::1', '2606:4700::1111', '81.2.69.143', '1.1.1.1'])(
  '%s is let through',
  (ip) => expect(isAroundHere(ip, cards)).toBe(false),
);

describe('where only the container knows its network', () => {
  // As in a container: the home's IPv6 network is there, but nothing here says which it is.
  const inside = () => ({
    lo: [card('127.0.0.1', 'IPv4'), card('::1', 'IPv6')],
    eth0: [card('172.18.0.2', 'IPv4'), card('fd00:1::2', 'IPv6'), card('fe80::2', 'IPv6')],
  });

  test('every IPv6 address is refused, since any could be a device at home', () => {
    expect(isAroundHere('2a02:8388:1:4200:9::9', inside)).toBe(true);
    expect(isAroundHere('2606:4700::1111', inside)).toBe(true);
    expect(isAroundHere('1.1.1.1', inside)).toBe(false);
  });

  test('a name with both kinds is reached over IPv4', async () => {
    const both = async () => ['2606:4700::1111', '1.1.1.1'];
    expect(await lookUpFromHere('x', inside, both)).toEqual(['1.1.1.1']);
    expect(await lookUpFromHere('x', cards, both)).toEqual(['2606:4700::1111', '1.1.1.1']);
  });

  test('a name that also leads somewhere private stays refused', async () => {
    const trap = async () => ['fd00:1::9', '1.1.1.1'];
    expect(await lookUpFromHere('x', inside, trap)).toEqual(['fd00:1::9', '1.1.1.1']);
  });
});
