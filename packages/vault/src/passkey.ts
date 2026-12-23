// SPDX-License-Identifier: Apache-2.0

// Passkeys here open the vault on this device only. No server sees them, so nothing about them is checked by one: what
// opens the vault is the secret the authenticator computes (the PRF extension of WebAuthn), not its signature.
import { type Bytes, random } from './bytes.ts';
import { VaultError } from './errors.ts';

export interface Passkeys {
  /** Whether this browser can do it at all. Whether an authenticator can shows only when one is used. */
  work(): Promise<boolean>;
  /** Makes a passkey and gives its ID and the secret it computes from `salt`. */
  create(app: string, person: string, salt: Bytes): Promise<{ id: Bytes; secret: Bytes }>;
  /** The secret once more. The person confirms with a finger, their face or a PIN. */
  secret(id: Bytes, salt: Bytes): Promise<Bytes>;
}

const failed = (why: string) => new VaultError('passkey_failed', why);
const unable = 'This passkey cannot protect a key. Use the passphrase.';

/** What the authenticator gave, checked: with a secret, and only after it has made sure who is there. */
function secretOf(credential: Credential | null): Bytes {
  const passkey = credential as PublicKeyCredential | null;
  const response = passkey?.response as AuthenticatorAssertionResponse | undefined;
  const flags = response?.authenticatorData && new Uint8Array(response.authenticatorData)[32];
  // Bit 2: a finger, a face or a PIN. A mere touch would let in whoever holds the device.
  if (!((flags ?? 0) & 4)) throw failed('The passkey did not ask who you are.');
  const secret = passkey?.getClientExtensionResults().prf?.results?.first;
  if (!secret) throw failed(unable);
  const bytes = ArrayBuffer.isView(secret)
    ? new Uint8Array(secret.buffer as ArrayBuffer, secret.byteOffset, secret.byteLength)
    : new Uint8Array(secret);
  if (bytes.length !== 32) throw failed(unable);
  return bytes.slice();
}

/** Cancelled, timed out, or no fitting passkey: the browser does not say which. */
async function asked<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch {
    throw failed('The passkey was not used.');
  }
}

export const browserPasskeys: Passkeys = {
  async work() {
    if (typeof PublicKeyCredential === 'undefined') return false;
    // Newer browsers say so. For the others, making one shows it.
    const known = await PublicKeyCredential.getClientCapabilities?.().catch(() => undefined);
    return known?.['extension:prf'] !== false;
  },

  async create(app, person, salt) {
    if (!(await browserPasskeys.work())) throw failed('This browser has no passkeys.');
    const credential = (await asked(() =>
      navigator.credentials.create({
        publicKey: {
          rp: { name: app },
          user: { id: random(16), name: person, displayName: person },
          // Nobody checks the answer, so nothing depends on this being fresh.
          challenge: random(32),
          pubKeyCredParams: [
            { type: 'public-key', alg: -7 },
            { type: 'public-key', alg: -257 },
          ],
          authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
          extensions: { prf: { eval: { first: salt } } },
        },
      }),
    )) as PublicKeyCredential | null;
    if (!credential?.getClientExtensionResults().prf?.enabled) throw failed(unable);
    const id = new Uint8Array(credential.rawId);
    // Few authenticators give the secret while they make the passkey, so it is asked for in any case. This also shows
    // that it will work next time.
    return { id, secret: await browserPasskeys.secret(id, salt) };
  },

  async secret(id, salt) {
    if (typeof PublicKeyCredential === 'undefined') throw failed('This browser has no passkeys.');
    return secretOf(
      await asked(() =>
        navigator.credentials.get({
          publicKey: {
            challenge: random(32),
            allowCredentials: [{ type: 'public-key', id }],
            userVerification: 'required',
            extensions: { prf: { eval: { first: salt } } },
          },
        }),
      ),
    );
  },
};
