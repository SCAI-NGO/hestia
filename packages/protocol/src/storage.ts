// SPDX-License-Identifier: Apache-2.0

// What Hestia's own pages say to the server about what is stored there, and about the password. Apps ask with `Usage`.
import * as v from 'valibot';
import { opaqueMessage } from './wire.ts';

const proof = v.pipe(v.string(), v.maxLength(64));

/** `GET /api/v1/usage`. In bytes, with what each record and file costs beside its content. */
export const Usage = v.object({
  /** What this app has stored. */
  bytes: v.number(),
  /** What may still be added, by all of the person's apps together. Null: nobody has set a limit. */
  left: v.nullable(v.number()),
});
export type Usage = v.InferOutput<typeof Usage>;

/** `GET /auth/storage` */
export const Storage = v.object({
  /** How much the person may store. Null: as much as there is. */
  limit: v.nullable(v.number()),
  apps: v.array(
    v.object({
      domain: v.string(),
      /** What the apps with this data have called themselves, as far as anybody remembers. */
      names: v.array(v.string()),
      bytes: v.number(),
    }),
  ),
});
export type Storage = v.InferOutput<typeof Storage>;

/** `POST /auth/storage/delete`: everything apps have stored under this domain, for good. */
export const StorageRef = v.object({ proof, domain: v.pipe(v.string(), v.maxLength(253)) });
export type StorageRef = v.InferOutput<typeof StorageRef>;

/** `GET /auth/server`, for admins. */
export const ServerState = v.object({
  version: v.string(),
  freeBytes: v.number(),
  /** Below this, nothing new is stored. */
  reserveBytes: v.number(),
  /** In seconds since 1970. Null: there has not been one. */
  lastBackup: v.nullable(v.number()),
});
export type ServerState = v.InferOutput<typeof ServerState>;

/** `POST /auth/password/start`, answered as `POST /auth/setup/start`. */
export const PasswordStartRequest = v.object({ registrationRequest: opaqueMessage });
export type PasswordStartRequest = v.InferOutput<typeof PasswordStartRequest>;

/** `POST /auth/password/finish`. The proof is that of the old password. */
export const PasswordFinishRequest = v.object({
  proof,
  flowId: v.pipe(v.string(), v.maxLength(64)),
  registrationRecord: opaqueMessage,
});
export type PasswordFinishRequest = v.InferOutput<typeof PasswordFinishRequest>;
