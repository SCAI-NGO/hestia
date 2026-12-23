// SPDX-License-Identifier: Apache-2.0

// What Hestia's own pages say to the server about the people who share it. Apps have no part in it.
import * as v from 'valibot';
import { opaqueMessage } from './wire.ts';

export const Role = v.picklist(['member', 'admin']);
export type Role = v.InferOutput<typeof Role>;

/** `removed` can still read, until the account is deleted. */
export const PersonState = v.picklist(['active', 'suspended', 'removed']);
export type PersonState = v.InferOutput<typeof PersonState>;

const id = v.pipe(v.string(), v.maxLength(64));
/** 256 bits in base64url. */
const secret = v.pipe(v.string(), v.regex(/^[\w-]{43}$/));
/** From `POST /auth/confirm/finish`: that the person has just typed their password. For one action, for a minute. */
const proof = v.pipe(v.string(), v.maxLength(64));

/** What an admin has done, or somebody with a link from an admin. */
export const PeopleEvent = v.picklist([
  'person.invited',
  'person.uninvited',
  'person.joined',
  'person.suspended',
  'person.reinstated',
  'person.removed',
  'person.made_admin',
  'person.made_member',
  'person.limited',
  'person.link_made',
  'person.link_used',
]);
export type PeopleEvent = v.InferOutput<typeof PeopleEvent>;

/** `GET /auth/people`. Times are seconds since 1970. */
export const People = v.object({
  people: v.array(
    v.object({
      id,
      username: v.string(),
      role: Role,
      state: PersonState,
      /** Whoever asks. */
      you: v.boolean(),
      since: v.number(),
      /** What they have stored, encrypted. */
      bytes: v.number(),
      /** How many bytes they may store. Null: `defaultLimit`. */
      limit: v.nullable(v.number()),
      /** When a removed person's account is deleted. */
      deletedFrom: v.optional(v.number()),
    }),
  ),
  invitations: v.array(
    v.object({
      id,
      /** The suggestion, or whose account it is. */
      username: v.optional(v.string()),
      role: Role,
      /** A new sign-in link for an account there is, not a new person. */
      renews: v.boolean(),
      expiresAt: v.number(),
    }),
  ),
  /** What everybody may store for whom nothing else is said. Null: as much as there is. */
  defaultLimit: v.nullable(v.number()),
  /** The latest first. Null: the command line did it, or nobody is known, or their account is gone. */
  log: v.array(
    v.object({
      at: v.number(),
      event: PeopleEvent,
      actor: v.nullable(v.string()),
      subject: v.nullable(v.string()),
    }),
  ),
});
export type People = v.InferOutput<typeof People>;

/** `POST /auth/confirm/start`, answered as `POST /auth/login/start`; the finish is that of signing in, too. */
export const ConfirmStartRequest = v.object({ startLoginRequest: opaqueMessage });
export type ConfirmStartRequest = v.InferOutput<typeof ConfirmStartRequest>;

export const ConfirmResponse = v.object({ proof });
export type ConfirmResponse = v.InferOutput<typeof ConfirmResponse>;

export const invitationDays = [1, 7, 30] as const;

/** `POST /auth/people/invite` */
export const NewInvitation = v.object({
  proof,
  username: v.optional(v.string()),
  role: Role,
  days: v.picklist(invitationDays),
});
export type NewInvitation = v.InferOutput<typeof NewInvitation>;

/** `POST /auth/people/link`: a new sign-in link for this person. */
export const PersonRef = v.object({ proof, id });
export type PersonRef = v.InferOutput<typeof PersonRef>;

/** What both of them answer. The link is told once. */
export const InvitationLink = v.object({ link: v.string(), expiresAt: v.number() });
export type InvitationLink = v.InferOutput<typeof InvitationLink>;

/** `POST /auth/people/withdraw` */
export const InvitationRef = v.object({ id });
export type InvitationRef = v.InferOutput<typeof InvitationRef>;

/** `POST /auth/people/change` */
export const PersonChange = v.object({
  proof,
  id,
  change: v.picklist(['suspend', 'reinstate', 'remove', 'make_admin', 'make_member']),
});
export type PersonChange = v.InferOutput<typeof PersonChange>;

/** `POST /auth/people/limit`. Null: what the server allows everybody. */
export const PersonLimit = v.object({
  proof,
  id,
  bytes: v.nullable(v.pipe(v.number(), v.safeInteger(), v.minValue(1))),
});
export type PersonLimit = v.InferOutput<typeof PersonLimit>;

/** `POST /auth/join/look`: what the link is for. */
export const JoinRequest = v.object({ secret });
export type JoinRequest = v.InferOutput<typeof JoinRequest>;

export const JoinDetails = v.object({
  username: v.optional(v.string()),
  /** The account is there and gets a new password. */
  renews: v.boolean(),
});
export type JoinDetails = v.InferOutput<typeof JoinDetails>;

/** `POST /auth/join/start`. The answer and the finish are those of setting up. */
export const JoinStartRequest = v.object({
  secret,
  /** Not looked at if the link is for an account there is. */
  username: v.string(),
  registrationRequest: opaqueMessage,
});
export type JoinStartRequest = v.InferOutput<typeof JoinStartRequest>;
