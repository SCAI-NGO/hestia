// SPDX-License-Identifier: AGPL-3.0-only
import { BlockList, isIP } from 'node:net';
import { type NetworkInterfaceInfo, networkInterfaces } from 'node:os';
import { isBlocked } from 'hestia-net';

/** What most providers give one home. All of it has the same beginning. */
const homePrefix = 56;

/**
 * Whether the proxy at home must not connect there. On top of everything that is not public, that is whatever is near:
 * with IPv6, each device at home has an address of the internet too, and only the router keeps strangers away from it.
 * This program is behind the router already.
 */
export function isAroundHere(
  ip: string,
  cards: () => NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces,
): boolean {
  if (isBlocked(ip)) return true;
  // Asked each time: a laptop moves, and providers give new addresses overnight.
  const near = new BlockList();
  for (const { address, family } of Object.values(cards()).flatMap((card) => card ?? [])) {
    if (family === 'IPv4') near.addAddress(address);
    else near.addSubnet(address, homePrefix, 'ipv6');
  }
  return near.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');
}
