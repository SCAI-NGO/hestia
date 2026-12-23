// SPDX-License-Identifier: AGPL-3.0-only
import { isIPv6 } from 'node:net';
import { ApiError } from './errors.ts';

const minute = 60_000;

/** Counts attempts per key over the last minute, in memory. */
export class Limiter {
  // In order of the last allowed attempt, the oldest first.
  readonly #attempts = new Map<string, readonly number[]>();
  readonly #now: () => number;
  readonly #maxKeys: number;

  constructor(now: () => number, maxKeys = 100_000) {
    this.#now = now;
    this.#maxKeys = maxKeys;
  }

  get size(): number {
    return this.#attempts.size;
  }

  /**
   * Whether `key` may try once more this minute. A refused attempt does not count. When full, it refuses new keys:
   * forgetting old ones would let a flood of keys lift the limit of another.
   */
  allow(key: string, perMinute: number): boolean {
    const now = this.#now();
    this.#forgetExpired(now);
    if (!this.#attempts.has(key) && this.#attempts.size >= this.#maxKeys) return false;
    const recent = (this.#attempts.get(key) ?? []).filter((at) => now - at < minute);
    if (recent.length >= perMinute) return false;
    this.#attempts.delete(key);
    this.#attempts.set(key, [...recent, now]);
    return true;
  }

  /** The same, but one attempt too many is refused with an error. */
  require(key: string, perMinute: number): void {
    if (this.allow(key, perMinute)) return;
    throw new ApiError(429, 'too_many_requests', 'Too many attempts. Wait a minute.', {
      'Retry-After': '60',
    });
  }

  #forgetExpired(now: number): void {
    for (const [key, attempts] of this.#attempts) {
      if (now - (attempts.at(-1) ?? 0) < minute) return;
      this.#attempts.delete(key);
    }
  }
}

/**
 * What stands for one client when counting: an IPv4 address, or the /64 of an IPv6 one, since a single client usually
 * has all of it. An IPv4 address written as IPv6 is that IPv4 address.
 */
export function networkOf(address: string): string {
  const plain = address.replace(/%.*$/, '');
  if (!isIPv6(plain)) return address;
  // The URL parser knows every spelling and returns one, in hexadecimal groups.
  const [head = '', tail] = new URL(`http://[${plain}]`).hostname.slice(1, -1).split('::');
  const before = head.split(':').filter(Boolean);
  const after = (tail ?? '').split(':').filter(Boolean);
  const zeros = new Array<string>(8 - before.length - after.length).fill('0');
  const groups = [...before, ...zeros, ...after];
  if (groups.slice(0, 6).join(':') === '0:0:0:0:0:ffff') {
    return groups
      .slice(6)
      .map((group) => Number.parseInt(group, 16))
      .flatMap((group) => [group >> 8, group & 0xff])
      .join('.');
  }
  return `${groups.slice(0, 4).join(':')}::/64`;
}
