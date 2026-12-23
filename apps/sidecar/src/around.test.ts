// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'bun:test';
import type { NetworkInterfaceInfo } from 'node:os';
import { isAroundHere } from './around.ts';

const card = (address: string, family: 'IPv4' | 'IPv6') =>
  ({ address, family }) as NetworkInterfaceInfo;
const cards = () => ({
  lo: [card('127.0.0.1', 'IPv4')],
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
