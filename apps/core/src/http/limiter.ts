// SPDX-License-Identifier: AGPL-3.0-only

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

  /** Whether `key` may try once more this minute. A refused attempt does not count. */
  allow(key: string, perMinute: number): boolean {
    const now = this.#now();
    const recent = (this.#attempts.get(key) ?? []).filter((at) => now - at < minute);
    if (recent.length >= perMinute) return false;
    this.#attempts.delete(key);
    this.#attempts.set(key, [...recent, now]);
    this.#trim(now);
    return true;
  }

  #trim(now: number): void {
    for (const [key, attempts] of this.#attempts) {
      const last = attempts.at(-1) ?? 0;
      if (now - last < minute && this.#attempts.size <= this.#maxKeys) return;
      this.#attempts.delete(key);
    }
  }
}
