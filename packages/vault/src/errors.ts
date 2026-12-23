// SPDX-License-Identifier: Apache-2.0

export type VaultErrorCode =
  /** Unlock first. */
  | 'locked'
  | 'wrong_passphrase'
  | 'weak_passphrase'
  /** It is time to type the passphrase again; the passkey alone does not do. */
  | 'passphrase_needed'
  /** Not supported here, cancelled, or not the right one. */
  | 'passkey_failed'
  /** This app has a vault already: join it or restore it. */
  | 'vault_exists'
  /** There is no vault on this device. */
  | 'no_vault'
  /** The backend's data is not what the vault on this device is for: another person's, or a new backend's. */
  | 'other_vault'
  /** A recovery key or device code that is wrong, used or expired. */
  | 'bad_code'
  /** Another device has changed the key: join again. */
  | 'key_changed'
  | 'too_large'
  | 'unreadable';

/** The only error this package throws on purpose. Its message is for people and holds nothing secret. */
export class VaultError extends Error {
  override readonly name = 'VaultError';
  readonly code: VaultErrorCode;

  constructor(code: VaultErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}
