// SPDX-License-Identifier: Apache-2.0
import { type Hestia, HestiaError, type TokenStore } from 'hestia-client';

const name = 'draft';

/**
 * Whatever an app keeps on the device lies on its disk, where the app lock protects nothing by itself. So it is sealed
 * with the vault's key first. The same goes for a copy of all data, in an app that works offline.
 */
export function keepDraft(hestia: Hestia, storage: TokenStore, text: string): Promise<void> {
  const keep = async () => {
    if (text) await storage.set(name, await hestia.vault.seal(name, text));
    else await storage.delete(name);
  };
  // One after another: with every key pressed, an earlier text could otherwise end up on top of a later one.
  last = last.then(keep, keep);
  return last;
}
let last = Promise.resolve();

export async function readDraft(hestia: Hestia, storage: TokenStore): Promise<string> {
  const sealed = await storage.get(name);
  if (!ArrayBuffer.isView(sealed)) return '';
  try {
    const text = await hestia.vault.open(name, sealed as Uint8Array<ArrayBuffer>);
    return typeof text === 'string' ? text : '';
  } catch (error) {
    if (!(error instanceof HestiaError) || error.code !== 'unreadable') throw error;
    await storage.delete(name);
    return '';
  }
}
