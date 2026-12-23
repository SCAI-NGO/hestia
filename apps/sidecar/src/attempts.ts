// SPDX-License-Identifier: AGPL-3.0-only
import { Refused } from './links.ts';

const minute = 60_000;
const wrongPerMinute = 5;
/** From everywhere together, or many addresses would be many tries. */
const wrongInAll = 30;

/**
 * Slows down guessing. One attempt after the other: checking a password takes half a second and much memory, and
 * those that come at once count as well.
 */
export class Attempts {
  #wrong: { address: string; at: number }[] = [];
  #last: Promise<unknown> = Promise.resolve();

  /** `work` calls `failed` if the guess was wrong. */
  of<T>(address: string, work: (failed: () => void) => Promise<T>): Promise<T> {
    const turn = this.#last.then(() => {
      const now = Date.now();
      this.#wrong = this.#wrong.filter(({ at }) => now - at < minute);
      const own = this.#wrong.filter((attempt) => attempt.address === address);
      if (own.length >= wrongPerMinute || this.#wrong.length >= wrongInAll) {
        throw new Refused('too_many', 'Too many attempts. Wait a minute.');
      }
      return work(() => this.#wrong.push({ address, at: now }));
    });
    this.#last = turn.catch(() => {});
    return turn;
  }
}
