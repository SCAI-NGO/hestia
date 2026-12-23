// SPDX-License-Identifier: Apache-2.0
import type { Hestia, Proof } from 'hestia-client';

// The vault holds the key to everything this app stores. The server never has it, and neither the login nor the
// server's owner can replace it. Most of it is one call each, straight from the panel (src/panels/Vault.tsx):
//
//   hestia.vault.state()                      'none' | 'locked' | 'unlocked'; locked again after every page load
//   hestia.vault.create(passphrase)           on a person's first device
//   hestia.vault.unlock({ passphrase })       or { passkey: true }
//   hestia.vault.lock()
//   hestia.vault.createRecoveryKey(proof)     show it once, and make sure it is written down
//   hestia.vault.restore(recoveryKey, passphrase)
//   hestia.vault.join(code, passphrase)       on a new device, with the code of an old one
//   hestia.vault.moveHere(proof)              after `other_vault`, if the person says that the vault is theirs
//
// Whatever passes the key on asks for a `proof`, also while the vault is open: someone may have picked up the phone.

/** An empty passphrase means: use the passkey. */
export const proofOf = (passphrase: string): Proof =>
  passphrase ? { passphrase } : { passkey: true };

export interface Offer {
  /** For the QR code. Whoever sees it while it is valid can read everything, so it is never stored or sent. */
  readonly code: string;
  readonly expiresAt: number;
  readonly ended: Promise<'used' | 'expired' | 'cancelled'>;
}

interface OfferOptions {
  /** Takes the code back, such as when its window is closed. */
  signal?: AbortSignal;
  everyMs?: number;
  now?: () => number;
  /** For tests. */
  used?: () => Promise<boolean>;
}

/** Adds a device: makes a code that works once, and waits until the other device has used it. */
export async function offerDeviceCode(
  hestia: Hestia,
  proof: Proof,
  { signal, everyMs = 2000, now = Date.now, used }: OfferOptions = {},
): Promise<Offer> {
  const offer = await hestia.vault.createDeviceCode(proof);
  const isUsed = used ?? (() => offer.used());
  const wait = async () => {
    while (!signal?.aborted) {
      // Without a connection for a moment: ask again, since the code is still valid.
      if (await isUsed().catch(() => false)) return 'used';
      if (now() / 1000 >= offer.expiresAt) return 'expired';
      await new Promise((resolve) => setTimeout(resolve, everyMs));
    }
    await offer.cancel();
    return 'cancelled';
  };
  return { code: offer.code, expiresAt: offer.expiresAt, ended: wait() };
}
