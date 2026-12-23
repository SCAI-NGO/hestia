// SPDX-License-Identifier: Apache-2.0

// Stands in for hestia-client until its encrypting part is there. To be deleted then.
import type { Hestia as Today } from 'hestia-client';

export type Proof = { passphrase: string } | { passkey: true };
export type VaultState = 'none' | 'locked' | 'unlocked';
export interface DeviceCode {
  readonly code: string;
  readonly expiresAt: number;
  used(): Promise<boolean>;
  cancel(): Promise<void>;
}
export interface Vault {
  state(): Promise<VaultState>;
  create(passphrase: string): Promise<void>;
  unlock(proof: Proof): Promise<void>;
  lock(): void;
  changePassphrase(proof: Proof, passphrase: string): Promise<void>;
  passkeysWork(): Promise<boolean>;
  hasPasskey(): Promise<boolean>;
  addPasskey(proof: Proof, userName: string): Promise<void>;
  removePasskey(): Promise<void>;
  createRecoveryKey(proof: Proof): Promise<string>;
  restore(recoveryKey: string, passphrase: string): Promise<void>;
  createDeviceCode(proof: Proof): Promise<DeviceCode>;
  join(code: string, passphrase: string): Promise<void>;
  removeOtherDevices(proof: Proof): Promise<void>;
  forget(): Promise<void>;
}

export type Write = { collection: string; key: string; base: number; rev?: number } & (
  | { value: unknown }
  | { deleted: true }
);
export type Opened = { id: string; rev: number; seq: number } & (
  | { state: 'ok'; collection: string; key: string; value: unknown }
  | { state: 'deleted'; collection: string; key: string }
  | { state: 'unreadable' }
);
export type Written =
  | { status: 'ok'; seq: number }
  | { status: 'conflict'; current: Opened | null }
  | { status: 'not_written' };
export interface Changes {
  epoch: string;
  records: Opened[];
  next: number;
  more: boolean;
  oldest: number;
}
export interface Records {
  write(
    items: Write[],
    options?: { mode?: 'all' | 'each' },
  ): Promise<{ epoch: string; results: Written[] }>;
  get(
    refs: { collection: string; key: string }[],
  ): Promise<{ epoch: string; records: (Opened | null)[] }>;
  changes(options: { since: number }): Promise<Changes>;
}
export interface BlobEntry {
  id: string;
  size: number;
  day: number;
}
export interface Blobs {
  upload(
    key: string,
    content: Blob,
    options?: { onProgress?: (sent: number) => void; signal?: AbortSignal },
  ): Promise<{ id: string; size: number }>;
  download(id: string, range?: { start: number; end: number }): Promise<Blob>;
  list(after?: string): Promise<{ epoch: string; blobs: BlobEntry[]; more: boolean }>;
  delete(id: string): Promise<void>;
}
export type Hestia = Omit<Today, 'records' | 'envelopes'> & {
  readonly vault: Vault;
  readonly records: Records;
  readonly blobs: Blobs;
};
