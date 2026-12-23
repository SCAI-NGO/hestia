// SPDX-License-Identifier: Apache-2.0

// One browser, several devices: each tab may play another one, with storage of its own (storage.ts). A real app has
// one device per browser and needs nothing of this.

export const mostDevices = 9;
const key = 'device';

/** Kept in sessionStorage, which belongs to the tab and survives the way to Hestia and back. */
export function deviceOfThisTab(): number {
  const address = new URL(location.href);
  const asked = address.searchParams.get(key);
  if (asked !== null) {
    address.searchParams.delete(key);
    history.replaceState(history.state, '', address);
    if (/^[1-9]$/.test(asked)) sessionStorage.setItem(key, asked);
  }
  return Number(sessionStorage.getItem(key) ?? 1);
}

/** Open it with `rel="noopener"`: otherwise the new tab starts with a copy of this one's sessionStorage. */
export const linkToDevice = (device: number) => `?${key}=${device}`;
