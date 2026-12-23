// SPDX-License-Identifier: AGPL-3.0-only

// Begun as Chatsundere's tests (apps/proxy-service/tests/blocked-ranges.test.ts at 3c9a55b).
import { describe, expect, test } from 'bun:test';
import { isBlocked } from './addresses.ts';

describe('refused', () => {
  test.each([
    ['this computer', '127.0.0.1'],
    ['this computer, elsewhere', '127.255.255.254'],
    ['no address', '0.0.0.0'],
    ['no address, elsewhere', '0.1.2.3'],
    ['a private network', '10.1.2.3'],
    ['a private network', '172.16.0.1'],
    ['a private network', '172.31.255.255'],
    ['a private network', '192.168.1.1'],
    ['a network of the provider, Tailscale too', '100.64.0.1'],
    ['a network of the provider, Tailscale too', '100.127.255.255'],
    ['link-local, where clouds hand out credentials', '169.254.169.254'],
    ["Azure's own", '168.63.129.16'],
    ["Oracle's own", '192.0.0.192'],
    ['for documentation', '192.0.2.1'],
    ['for documentation', '198.51.100.1'],
    ['for documentation', '203.0.113.1'],
    ['a relay of 6to4', '192.88.99.1'],
    ['for measuring', '198.18.0.1'],
    ['for measuring', '198.19.255.255'],
    ['many at once', '224.0.0.1'],
    ['reserved', '240.0.0.1'],
    ['everybody', '255.255.255.255'],
  ])('IPv4: %s, %s', (_, ip) => expect(isBlocked(ip)).toBe(true));

  test.each([
    ['this computer', '::1'],
    ['no address', '::'],
    ['a private network', 'fc00::1'],
    ["Amazon's own", 'fd00:ec2::254'],
    ['link-local', 'fe80::1'],
    ['link-local with its interface', 'fe80::1%eth0'],
    ['site-local', 'fec0::1'],
    ['many at once', 'ff02::1'],
    ['an IPv4 address in it', '::ffff:127.0.0.1'],
    ['the same in hexadecimal', '::ffff:7f00:1'],
    ['the same written out', '0:0:0:0:0:FFFF:7F00:0001'],
    ['an IPv4 address in it, metadata', '::ffff:a9fe:a9fe'],
    ['an IPv4 address in it, the old way', '::7f00:1'],
    ['an IPv4 address in it, the old way, public', '::1.1.1.1'],
    ['an IPv4 address behind NAT64', '64:ff9b::7f00:1'],
    ['an IPv4 address behind NAT64, dotted', '64:ff9b::10.0.0.1'],
    ['zeros behind NAT64', '64:ff9b::'],
    ["a network's own NAT64", '64:ff9b:1::1.1.1.1'],
    ['an IPv4 address in 6to4', '2002:7f00:0001::'],
    ['Teredo', '2001:0:1::1'],
    ['for documentation', '2001:db8::1'],
    ['for documentation', '3fff::1'],
    ['nobody has it yet', '4000::1'],
    ['nobody has it yet', '100::1'],
  ])('IPv6: %s, %s', (_, ip) => expect(isBlocked(ip)).toBe(true));

  test.each([
    '',
    'localhost',
    '1.1.1',
    '1.1.1.1.1',
    '256.1.1.1',
    '2130706433',
    '0x7f000001',
    '[::1]',
  ])('what is no address: "%s"', (ip) => expect(isBlocked(ip)).toBe(true));
});

describe('let through', () => {
  test.each([
    '1.1.1.1',
    '104.20.23.154',
    '100.63.255.255',
    '100.128.0.0',
    '172.15.255.255',
    '172.32.0.0',
    '192.0.1.1',
    '223.255.255.255',
    '2606:4700::1',
    '2a00:1450:4001:80b::200e',
    // How a network with IPv6 only reaches the rest.
    '64:ff9b::101:101',
    '::ffff:1.1.1.1',
  ])('%s', (ip) => expect(isBlocked(ip)).toBe(false));
});
