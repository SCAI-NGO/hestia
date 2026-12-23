// SPDX-License-Identifier: Apache-2.0

// What goes over the wire, as both sides check it. The OPAQUE messages are base64url strings, exactly as
// @serenity-kit/opaque writes them; what is inside them is for that library to judge.
import * as v from 'valibot';

export const opaqueMessage = v.pipe(v.string(), v.maxLength(1024), v.regex(/^[\w-]+$/));
const flowId = v.pipe(v.string(), v.maxLength(64));

/** Every error, whatever the endpoint. `code` is for programs, `message` for people. */
export const ErrorBody = v.object({
  error: v.object({ code: v.string(), message: v.string() }),
});
export type ErrorBody = v.InferOutput<typeof ErrorBody>;

/** `GET /auth/state` */
export const AuthState = v.object({
  needsSetup: v.boolean(),
  signedIn: v.boolean(),
  username: v.optional(v.string()),
  /** The person is an admin of a server for several people. */
  managesPeople: v.optional(v.boolean()),
  /** The person is an admin, on whatever kind of server. */
  isAdmin: v.optional(v.boolean()),
  /** The person was removed and can only read, until the account is deleted, in seconds since 1970. */
  deletedFrom: v.optional(v.number()),
  /** Where the operator wants people to go from here. */
  appUrl: v.optional(v.string()),
  brand: v.object({ name: v.string() }),
});
export type AuthState = v.InferOutput<typeof AuthState>;

/** `POST /auth/setup/start` */
export const SetupStartRequest = v.object({
  setupToken: v.string(),
  username: v.string(),
  registrationRequest: opaqueMessage,
});
export type SetupStartRequest = v.InferOutput<typeof SetupStartRequest>;

export const SetupStartResponse = v.object({ flowId, registrationResponse: opaqueMessage });
export type SetupStartResponse = v.InferOutput<typeof SetupStartResponse>;

/** `POST /auth/setup/finish` */
export const SetupFinishRequest = v.object({ flowId, registrationRecord: opaqueMessage });
export type SetupFinishRequest = v.InferOutput<typeof SetupFinishRequest>;

/** `POST /auth/login/start` */
export const LoginStartRequest = v.object({
  username: v.string(),
  startLoginRequest: opaqueMessage,
});
export type LoginStartRequest = v.InferOutput<typeof LoginStartRequest>;

export const LoginStartResponse = v.object({ flowId, loginResponse: opaqueMessage });
export type LoginStartResponse = v.InferOutput<typeof LoginStartResponse>;

/** `POST /auth/login/finish` */
export const LoginFinishRequest = v.object({ flowId, finishLoginRequest: opaqueMessage });
export type LoginFinishRequest = v.InferOutput<typeof LoginFinishRequest>;

/** What an app may be allowed to do. */
export const Scope = v.picklist(['records', 'blobs', 'proxy', 'link']);
export type Scope = v.InferOutput<typeof Scope>;

/** What one request to the records may hold. Sizes are in bytes. */
export const limits = {
  batchItems: 100,
  batchBytes: 4 * 1024 * 1024,
  recordBytes: 2 * 1024 * 1024,
} as const;

/** The most bytes a request to the records may have: a full batch in base64url, which adds a third, and its JSON. */
export const requestBytes = 6 * 1024 * 1024;

/** The most bytes of record bodies one answer holds; beyond it, `answer_too_large`: send fewer (docs/adr/0019). */
export const answerBytes = 16 * 1024 * 1024;

/** The most bytes of a blob one request may bring. How large a whole blob may be, each server says itself. */
export const blobPartBytes = 5 * 1024 * 1024;

/** `GET /.well-known/hestia` */
export const Discovery = v.object({
  service: v.literal('hestia'),
  version: v.string(),
  mode: v.picklist(['easy', 'pro']),
  api: v.string(),
  limits: v.object({
    batchItems: v.number(),
    batchBytes: v.number(),
    recordBytes: v.number(),
    blobBytes: v.number(),
    blobPartBytes: v.number(),
  }),
  features: v.array(v.string()),
});
export type Discovery = v.InferOutput<typeof Discovery>;

/** Errors of `POST /oauth/register` and `POST /oauth/token`, in the form RFC 6749 and RFC 7591 give them. */
export const OAuthErrorBody = v.object({ error: v.string(), error_description: v.string() });
export type OAuthErrorBody = v.InferOutput<typeof OAuthErrorBody>;

/** The answer of `POST /oauth/register` (RFC 7591), with `app_domain` as our own field. */
export const RegistrationResponse = v.object({
  client_id: v.string(),
  client_id_issued_at: v.number(),
  client_name: v.string(),
  app_domain: v.string(),
  redirect_uris: v.array(v.string()),
  token_endpoint_auth_method: v.literal('none'),
  grant_types: v.array(v.string()),
  response_types: v.array(v.string()),
  scope: v.string(),
});
export type RegistrationResponse = v.InferOutput<typeof RegistrationResponse>;

/** What an app sends a person to `/oauth/authorize` with. The page passes it on to the two endpoints below. */
export const AuthorizationRequest = v.object({
  response_type: v.literal('code'),
  client_id: v.string(),
  redirect_uri: v.string(),
  scope: v.string(),
  state: v.pipe(v.string(), v.minLength(1), v.maxLength(1024)),
  code_challenge: v.pipe(v.string(), v.regex(/^[\w-]{43}$/)),
  code_challenge_method: v.literal('S256'),
});
export type AuthorizationRequest = v.InferOutput<typeof AuthorizationRequest>;

/** `GET /oauth/request?…`: what the person decides about. `appName` is the app's own claim. */
export const ApprovalDetails = v.object({
  appName: v.string(),
  origin: v.string(),
  domain: v.string(),
  scopes: v.array(Scope),
  /** Other origins this person has let into the same domain. */
  otherOrigins: v.array(v.string()),
});
export type ApprovalDetails = v.InferOutput<typeof ApprovalDetails>;

/** `POST /oauth/approve`. `otherOrigins` is what the person was shown; if it is out of date, nothing is approved. */
export const ApproveRequest = v.object({
  ...AuthorizationRequest.entries,
  approve: v.boolean(),
  otherOrigins: v.array(v.string()),
});
export type ApproveRequest = v.InferOutput<typeof ApproveRequest>;

export const ApproveResponse = v.object({ redirect: v.string() });
export type ApproveResponse = v.InferOutput<typeof ApproveResponse>;

/** `POST /auth/apps/end`: which app to remove. */
export const AppRef = v.object({ origin: v.string(), domain: v.string() });
export type AppRef = v.InferOutput<typeof AppRef>;

/** `GET /auth/apps`: the apps the person has let in. */
export const ConnectedApps = v.object({
  apps: v.array(
    v.object({
      ...AppRef.entries,
      /** What the app calls itself. */
      appName: v.string(),
      /** When it first got its present access, in seconds since 1970. */
      since: v.number(),
      /** In how many browsers it is connected. */
      connections: v.number(),
    }),
  ),
});
export type ConnectedApps = v.InferOutput<typeof ConnectedApps>;

/** The answer of `POST /oauth/token`. */
export const TokenResponse = v.object({
  access_token: v.string(),
  token_type: v.literal('Bearer'),
  expires_in: v.number(),
  refresh_token: v.string(),
  scope: v.string(),
  /** Names whose data this is, for this app only: the same on all of a person's devices. Nothing else can be read from it. */
  space: v.string(),
});
export type TokenResponse = v.InferOutput<typeof TokenResponse>;

/** The one way to write some bytes in base64url: no padding, and no leftover bits that are not zero. */
function isBase64url(text: string): boolean {
  if (!/^[\w-]*$/.test(text)) return false;
  const last = text.at(-1) ?? '';
  if (text.length % 4 === 2) return 'AQgw'.includes(last);
  if (text.length % 4 === 3) return 'AEIMQUYcgkosw048'.includes(last);
  return text.length % 4 === 0;
}

const binary = v.pipe(v.string(), v.check(isBase64url));
/** 16 bytes. */
const recordId = v.pipe(v.string(), v.length(22), v.check(isBase64url));
const revisionOrNone = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const revision = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const envelope = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(65535));

/** A list in a request. Its length is checked first, so that a huge one costs nothing. */
const requestList = <const S extends v.GenericSchema>(item: S) =>
  v.pipe(v.array(v.unknown()), v.minLength(1), v.maxLength(limits.batchItems), v.array(item));

/** One write. `base` is the revision it builds on, 0 for a new record; a deletion is a write as well. */
export const WriteItem = v.strictObject({
  collection: recordId,
  id: recordId,
  base: revisionOrNone,
  rev: revision,
  deleted: v.boolean(),
  envelope,
  body: binary,
});
export type WriteItem = v.InferOutput<typeof WriteItem>;

/**
 * `POST /api/v1/records/batch`. `all`, the default, writes everything or nothing; `each` writes what is not in conflict,
 * for bulk uploads.
 */
export const BatchRequest = v.strictObject({
  items: requestList(WriteItem),
  mode: v.optional(v.picklist(['all', 'each']), 'all'),
});
export type BatchRequest = v.InferOutput<typeof BatchRequest>;

export const StoredRecord = v.object({
  collection: recordId,
  id: recordId,
  rev: revision,
  seq: revision,
  deleted: v.boolean(),
  envelope,
  body: binary,
});
export type StoredRecord = v.InferOutput<typeof StoredRecord>;

/** `current` is null if the server does not have the record. */
export const WriteResult = v.variant('status', [
  v.object({ status: v.literal('ok'), seq: revision }),
  v.object({ status: v.literal('conflict'), current: v.nullable(StoredRecord) }),
  v.object({ status: v.literal('not_written') }),
]);
export type WriteResult = v.InferOutput<typeof WriteResult>;

/** One result per item, in their order. With `mode: all` the status is 200 if all are `ok`, else 409 and none is. */
export const BatchResponse = v.object({ epoch: v.string(), results: v.array(WriteResult) });
export type BatchResponse = v.InferOutput<typeof BatchResponse>;

/** `POST /api/v1/records/get` */
export const GetRequest = v.strictObject({
  records: requestList(v.strictObject({ collection: recordId, id: recordId })),
});
export type GetRequest = v.InferOutput<typeof GetRequest>;

/** The records in the order asked, null for those the server does not have. */
export const GetResponse = v.object({
  epoch: v.string(),
  records: v.array(v.nullable(StoredRecord)),
});
export type GetResponse = v.InferOutput<typeof GetResponse>;

/** What the change feed says about a record without its content. */
export const RecordHead = v.object({
  collection: recordId,
  id: recordId,
  rev: revision,
  seq: revision,
  deleted: v.boolean(),
});
export type RecordHead = v.InferOutput<typeof RecordHead>;

const changesOf = <const S extends v.GenericSchema>(record: S) =>
  v.object({
    epoch: v.string(),
    records: v.array(record),
    /** What to send as `since` next time. */
    next: revisionOrNone,
    /** Whether there is another page. */
    more: v.boolean(),
    /** Whoever comes with a lower `since`, 0 excepted, may have missed deletions and has to compare everything. */
    oldest: revisionOrNone,
  });

/** `GET /api/v1/records/changes?since=…`: every record with a higher `seq`, once, in its latest state. */
export const ChangesResponse = changesOf(StoredRecord);
export type ChangesResponse = v.InferOutput<typeof ChangesResponse>;

/** The same with `bodies=false`. */
export const HeadsResponse = changesOf(RecordHead);
export type HeadsResponse = v.InferOutput<typeof HeadsResponse>;

/** The most records on one page of the change feed. */
export const pageRecords = 200;
export const pageHeads = 1000;
/** The most bytes of record bodies on one page, unless a single record is larger. */
export const pageBytes = 8 * 1024 * 1024;

/** What an event of `GET /api/v1/events` says: where the feed stands now. The first one comes at once. */
export const FeedState = v.object({ epoch: v.string(), seq: revisionOrNone });
export type FeedState = v.InferOutput<typeof FeedState>;

/** What an app may keep in key envelopes. `bodyBytes` is before base64url. */
export const envelopeLimits = { count: 100, bodyBytes: 64 * 1024 } as const;

/** The server can read it, so it should not say anything about the person. `.` and `..` mean something in an address. */
export const EnvelopeLabel = v.pipe(v.string(), v.regex(/^(?!\.{1,2}$)[a-z0-9._-]{1,64}$/));
/** In seconds since 1970. */
const expiry = v.nullable(revision);

/** `GET /api/v1/envelopes/{label}` */
export const KeyEnvelope = v.object({
  label: EnvelopeLabel,
  /** Grows with every change. Not by one, and not from 1. */
  rev: revision,
  expiresAt: expiry,
  body: binary,
});
export type KeyEnvelope = v.InferOutput<typeof KeyEnvelope>;

/** `GET /api/v1/envelopes`, by label. */
export const EnvelopesResponse = v.object({
  envelopes: v.array(v.object({ label: EnvelopeLabel, rev: revision, expiresAt: expiry })),
});
export type EnvelopesResponse = v.InferOutput<typeof EnvelopesResponse>;

/** `PUT /api/v1/envelopes/{label}`. `base` is the revision it replaces, 0 if there is none yet. */
export const EnvelopeRequest = v.strictObject({
  base: revisionOrNone,
  body: binary,
  /** In seconds from now, so that it does not depend on the device's clock. Not at all unless given; ten years at most. */
  expiresIn: v.optional(v.pipe(revision, v.maxValue(315_360_000))),
});
export type EnvelopeRequest = v.InferInput<typeof EnvelopeRequest>;

/** With status 409 it is a conflict and nothing was written. `current` is null if there is no such envelope. */
export const EnvelopeResult = v.variant('status', [
  v.object({ status: v.literal('ok'), rev: revision }),
  v.object({ status: v.literal('conflict'), current: v.nullable(KeyEnvelope) }),
]);
export type EnvelopeResult = v.InferOutput<typeof EnvelopeResult>;

/** Chosen by the app, 16 bytes. */
export const BlobId = recordId;
const blobSize = revision;
/** SHA-256 of the whole blob, 32 bytes. */
const checksum = v.pipe(v.string(), v.length(43), v.check(isBase64url));

/** `POST /api/v1/blobs`: starts an upload, or asks how far it is. */
export const BlobStartRequest = v.strictObject({ id: BlobId, size: blobSize });
export type BlobStartRequest = v.InferOutput<typeof BlobStartRequest>;

/** Of that and of `PATCH /api/v1/blobs/{id}`: how many bytes the server has, so where the next part begins. */
export const BlobProgress = v.object({ received: revisionOrNone });
export type BlobProgress = v.InferOutput<typeof BlobProgress>;

/** `POST /api/v1/blobs/{id}/commit` */
export const BlobCommitRequest = v.strictObject({ sha256: checksum });
export type BlobCommitRequest = v.InferOutput<typeof BlobCommitRequest>;

export const BlobInfo = v.object({
  id: BlobId,
  size: blobSize,
  /** The UTC day it was completed, in days since 1970. */
  day: revisionOrNone,
});
export type BlobInfo = v.InferOutput<typeof BlobInfo>;

/** The most blobs on one page of the list. */
export const pageBlobs = 1000;

/** `GET /api/v1/blobs?after={id}`, in the order of their IDs' bytes. */
export const BlobsResponse = v.object({
  epoch: v.string(),
  blobs: v.array(BlobInfo),
  more: v.boolean(),
});
export type BlobsResponse = v.InferOutput<typeof BlobsResponse>;
