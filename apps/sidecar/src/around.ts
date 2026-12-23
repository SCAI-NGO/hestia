// SPDX-License-Identifier: AGPL-3.0-only
import { BlockList, isIP } from 'node:net';
import { type NetworkInterfaceInfo, networkInterfaces } from 'node:os';
import { isBlocked, lookUp } from 'hestia-net';

/** What most providers give one home. All of it has the same beginning. */
const homePrefix = 56;

type Cards = () => NodeJS.Dict<NetworkInterfaceInfo[]>;

/**
 * Whether the proxy at home must not connect there. On top of everything that is not public, that is whatever is near:
 * with IPv6, each device at home has an address of the internet too, and only the router keeps strangers away from it.
 * This program is behind the router already. In most containers nothing says which addresses those are, so there every
 * IPv6 address counts as near.
 */
export function isAroundHere(ip: string, cards: Cards = networkInterfaces): boolean {
  if (isBlocked(ip)) return true;
  if (isIP(ip) === 6 && !knowsItsNetwork(cards)) return true;
  // Asked each time: a laptop moves, and providers give new addresses overnight.
  const near = new BlockList();
  for (const { address, family } of Object.values(cards()).flatMap((card) => card ?? [])) {
    if (family === 'IPv4') near.addAddress(address);
    // The others are refused above. Around `::1` there would also be every IPv4 address, as IPv6 can write them.
    else if (!isBlocked(address)) near.addSubnet(address, homePrefix, 'ipv6');
  }
  return near.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');
}

const knowsItsNetwork = (cards: Cards) =>
  Object.values(cards())
    .flatMap((card) => card ?? [])
    .some(({ address, family }) => family === 'IPv6' && !isBlocked(address));

/**
 * Leaves out the public IPv6 addresses that `isAroundHere` would refuse only for not knowing better. Most names have
 * others as well. Private ones stay, since a name that leads there has something in mind.
 */
export async function lookUpFromHere(
  name: string,
  cards: Cards = networkInterfaces,
  lookup: typeof lookUp = lookUp,
): Promise<string[]> {
  const found = await lookup(name);
  if (knowsItsNetwork(cards)) return found;
  return found.filter((address) => isIP(address) !== 6 || isBlocked(address));
}
