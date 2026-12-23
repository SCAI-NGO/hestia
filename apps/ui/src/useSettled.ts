// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react';

/** Longer than a double-click takes, and too short to be in anyone's way. */
const settleMs = 800;

/**
 * Whether the page has been in front of the person for a moment. False again when it comes back to the front, and when
 * `shown` changes. A click meant for something that lay over the page must not count as an answer to it.
 */
export function useSettled(shown: unknown): boolean {
  const [settled, setSettled] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: whoever sees something new needs a moment again
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      setSettled(false);
      clearTimeout(timer);
      timer = setTimeout(() => setSettled(true), settleMs);
    };
    start();
    window.addEventListener('focus', start);
    document.addEventListener('visibilitychange', start);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', start);
      document.removeEventListener('visibilitychange', start);
    };
  }, [shown]);
  return settled;
}
