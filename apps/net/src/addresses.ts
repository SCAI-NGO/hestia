// SPDX-License-Identifier: AGPL-3.0-only

// After Chatsundere's (apps/proxy-service/src/egress/blocked-ranges.ts at 3c9a55b). For IPv6 the other way round: what
// is not known to be public is refused.
import { BlockList, isIP } from 'node:net';

function listOf(family: 'ipv4' | 'ipv6', ranges: string[]): (ip: string) => boolean {
  const list = new BlockList();
  for (const range of ranges) {
    const [base = '', bits] = range.split('/');
    list.addSubnet(base, Number(bits), family);
  }
  return (ip) => list.check(ip, family);
}

const special4 = listOf('ipv4', [
  '0.0.0.0/8', // "this network"; Linux takes it for this computer
  '10.0.0.0/8', // private
  '100.64.0.0/10', // a provider's own network; Tailscale; Alibaba's metadata
  '127.0.0.0/8', // this computer
  '168.63.129.16/32', // public by its number, but Azure's own on every machine there
  '169.254.0.0/16', // link-local; most clouds' metadata
  '172.16.0.0/12', // private
  '192.0.0.0/24', // protocols; Oracle's metadata
  '192.0.2.0/24', // documentation
  '192.88.99.0/24', // 6to4 relays
  '192.168.0.0/16', // private
  '198.18.0.0/15', // measurements
  '198.51.100.0/24', // documentation
  '203.0.113.0/24', // documentation
  '224.0.0.0/4', // multicast
  '240.0.0.0/4', // reserved, and broadcast
]);

/** All that has been given out as public so far. */
const public6 = listOf('ipv6', ['2000::/3']);
const special6 = listOf('ipv6', [
  '2001::/23', // protocols, Teredo among them
  '2001:db8::/32', // documentation
  '2002::/16', // 6to4, which holds an IPv4 address
  '3fff::/20', // documentation
]);

/**
 * Whether a proxy must not connect there: anything but a public address of the internet. Takes an address as name
 * resolution gives it, never a name, and refuses what is no address.
 */
export function isBlocked(ip: string): boolean {
  if (isIP(ip) === 4) return special4(ip);
  // With an interface behind it, it is local.
  if (isIP(ip) !== 6 || ip.includes('%')) return true;
  const inside = ipv4In(ip);
  return inside ? special4(inside) : !public6(ip) || special6(ip);
}

/** The IPv4 address that is really meant: written as IPv6, or behind NAT64, where only its operator could forbid it. */
function ipv4In(ip: string): string | undefined {
  // The URL parser knows every spelling and returns one.
  const address = new URL(`http://[${ip}]`).hostname.slice(1, -1);
  const last = /^(?:::ffff:|64:ff9b::)([\da-f]*)(?::([\da-f]+))?$/.exec(address);
  if (!last) return undefined;
  const [, first = '', second] = last;
  // One group alone is the last one.
  const [high, low] = (second === undefined ? ['0', first || '0'] : [first, second]).map((group) =>
    Number.parseInt(group, 16),
  ) as [number, number];
  return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');
}
