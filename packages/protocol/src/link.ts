// SPDX-License-Identifier: Apache-2.0

// What an app and the program at home say to each other, and both to the relay between them. The README describes it
// for other languages.
import * as v from 'valibot';

export const linkLimits = {
  /** Requests and WebSockets at the same time on one connection. */
  streams: 128,
  /** Apps connected to one home at the same time. The relay keeps to it, and the program at home checks. */
  apps: 64,
  /** Bytes of one stream that may wait for their reader, padding included. */
  streamCredit: 256 * 1024,
  /** Bytes of all streams that may be on their way, padding included. So this is all the relay ever has to hold. */
  connectionCredit: 1024 * 1024,
  /** Names and values of all headers of a request or an answer. */
  headBytes: 64 * 1024,
  bodyBytes: 64 * 1024 * 1024,
  socketMessageBytes: 16 * 1024 * 1024,
} as const;

export const Frame = {
  SERVICES: 1,
  OPEN: 2,
  HEAD: 3,
  DATA: 4,
  END: 5,
  ABORT: 6,
  ERROR: 7,
  CREDIT: 8,
  WS_OPEN: 9,
  WS_READY: 10,
  WS_DATA: 11,
  WS_CLOSE: 12,
  TARGET_OPEN: 13,
  TARGET_ASK: 14,
} as const;
export type FrameType = (typeof Frame)[keyof typeof Frame];
const frameTypes: ReadonlySet<number> = new Set(Object.values(Frame));

const headerBytes = 7;
const smallest = 512;
/** The most one Noise message holds. */
const largest = 65_519;
/** The most content one frame holds. */
export const framePayloadBytes = largest - headerBytes;

/** The length on the wire of a frame with that much content: only a few lengths, so that they say little. */
export function paddedLength(payloadBytes: number): number {
  const needed = payloadBytes + headerBytes;
  if (needed > largest) throw new RangeError('Too much for one frame');
  let length = smallest;
  while (length < needed) length *= 2;
  return Math.min(length, largest);
}

/** Length, type, stream, content, zeros. */
export function pack(type: FrameType, stream: number, payload: Uint8Array): Uint8Array {
  const plain = new Uint8Array(paddedLength(payload.length));
  const view = new DataView(plain.buffer);
  view.setUint16(0, payload.length);
  view.setUint8(2, type);
  view.setUint32(3, stream);
  plain.set(payload, headerBytes);
  return plain;
}

export interface Unpacked {
  type: FrameType;
  stream: number;
  payload: Uint8Array;
}

/** Throws on anything `pack` would not make. */
export function unpack(plain: Uint8Array): Unpacked {
  if (plain.length < headerBytes) throw new Error('Not a frame');
  const view = new DataView(plain.buffer, plain.byteOffset, plain.byteLength);
  const length = view.getUint16(0);
  const type = view.getUint8(2);
  if (headerBytes + length > plain.length || !frameTypes.has(type)) throw new Error('Not a frame');
  return {
    type: type as FrameType,
    stream: view.getUint32(3),
    payload: plain.subarray(headerBytes, headerBytes + length),
  };
}

/** In `WS_DATA`, the first byte. A long message comes in several frames. */
export const SocketFlag = { BINARY: 1, LAST: 2 } as const;

const text = new TextEncoder();
const strict = new TextDecoder('utf-8', { fatal: true });

export const writeJson = (value: unknown): Uint8Array => text.encode(JSON.stringify(value));

/** Throws if the bytes are not JSON of that shape. */
export function readJson<T extends v.GenericSchema>(
  schema: T,
  bytes: Uint8Array,
): v.InferOutput<T> {
  return v.parse(schema, JSON.parse(strict.decode(bytes)));
}

const Headers = v.array(v.tuple([v.string(), v.string()]));
const Path = v.pipe(v.string(), v.startsWith('/'));

const Method = v.pipe(v.string(), v.regex(/^[A-Z]{1,20}$/));

export const Open = v.object({
  service: v.string(),
  method: Method,
  /** With the query, and always below the service's own address. */
  path: Path,
  headers: Headers,
});
export type Open = v.InferOutput<typeof Open>;

export const Head = v.object({
  status: v.pipe(v.number(), v.integer(), v.minValue(200), v.maxValue(599)),
  headers: Headers,
});
export type Head = v.InferOutput<typeof Head>;

/** A call to an address on the internet, made at home. What follows is as after `OPEN`. */
export const TargetOpen = v.object({
  method: Method,
  url: v.string(),
  headers: Headers,
});
export type TargetOpen = v.InferOutput<typeof TargetOpen>;

export const SocketOpen = v.object({
  service: v.string(),
  path: Path,
  protocols: v.array(v.string()),
});
export type SocketOpen = v.InferOutput<typeof SocketOpen>;

export const SocketReady = v.object({ protocol: v.string() });
export const SocketClose = v.object({ code: v.number(), reason: v.string() });
export type SocketClose = v.InferOutput<typeof SocketClose>;

/** Why a stream failed at home. */
export const Failure = v.object({
  code: v.picklist([
    'not_linked',
    'service_unreachable',
    'bad_request',
    'too_large',
    'too_many',
    'target_not_approved',
    'target_blocked',
    'target_unreachable',
    'too_many_waiting',
  ]),
});
export type Failure = v.InferOutput<typeof Failure>;

/** What an app may use. Never an address: that stays at home. */
export const Services = v.object({
  services: v.array(v.object({ id: v.string(), name: v.string(), classes: v.array(v.string()) })),
});
export type Services = v.InferOutput<typeof Services>;

// --- codes ----------------------------------------------------------------------------------------------------------

/** What the QR code at home gives an app. All three are random: 16, 16 and 32 bytes. */
export interface LinkSecret {
  homeId: Uint8Array;
  linkId: Uint8Array;
  key: Uint8Array;
}

const linkPrefix = 'hestia-link:1.';
const enrolmentPrefix = 'hestia-home:1.';

export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/** Null if it isn't base64url. */
export function fromBase64Url(value: string): Uint8Array | null {
  if (!/^[\w-]*$/.test(value)) return null;
  try {
    const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/'));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

export function writeLinkCode({ homeId, linkId, key }: LinkSecret): string {
  return linkPrefix + toBase64Url(Uint8Array.of(...homeId, ...linkId, ...key));
}

/** Spaces and line breaks do no harm: people copy codes from terminals and messages. */
export function readLinkCode(code: string): LinkSecret | 'enrolment_code' | null {
  const plain = code.replace(/\s+/g, '');
  if (plain.startsWith(enrolmentPrefix)) return 'enrolment_code';
  if (!plain.startsWith(linkPrefix)) return null;
  const bytes = fromBase64Url(plain.slice(linkPrefix.length));
  if (bytes?.length !== 64) return null;
  return { homeId: bytes.slice(0, 16), linkId: bytes.slice(16, 32), key: bytes.slice(32) };
}

/** What Hestia's page gives the program at home: where the server is, and a secret that works once. */
export const Enrolment = v.object({ server: v.string(), secret: v.string() });
export type Enrolment = v.InferOutput<typeof Enrolment>;

export function writeEnrolmentCode(enrolment: Enrolment): string {
  return enrolmentPrefix + toBase64Url(writeJson(enrolment));
}

export function readEnrolmentCode(code: string): Enrolment | null {
  const plain = code.replace(/\s+/g, '');
  if (!plain.startsWith(enrolmentPrefix)) return null;
  const bytes = fromBase64Url(plain.slice(enrolmentPrefix.length));
  try {
    return bytes && readJson(Enrolment, bytes);
  } catch {
    return null;
  }
}

/** Bound into the handshake, so that a connection meant for one home or link cannot be led to another. */
export function linkPrologue(homeId: Uint8Array, linkId: Uint8Array): Uint8Array {
  return Uint8Array.of(...text.encode('hestia-link/1'), ...homeId, ...linkId);
}

// --- Hestia's own part ------------------------------------------------------------------------------------------------

export const homesPerPerson = 5;
const homeName = v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(60));

/** `GET /auth/homes`: the person's home links. */
export const Homes = v.object({
  homes: v.array(
    v.object({
      id: v.string(),
      name: v.string(),
      online: v.boolean(),
      /** Whether the program at home has been set up with its code yet. */
      enrolled: v.boolean(),
    }),
  ),
});
export type Homes = v.InferOutput<typeof Homes>;

/** `POST /auth/homes` */
export const NewHome = v.object({ name: homeName });
/** `code` is for the program at home. It is shown once, and good for ten minutes. */
export const NewHomeResponse = v.object({ id: v.string(), code: v.string() });
/** `POST /auth/homes/end` */
export const HomeRef = v.object({ id: v.string() });

/** `POST /link/enrol`, by the program at home. */
export const EnrolRequest = v.object({ secret: v.string() });
export const EnrolResponse = v.object({ id: v.string(), name: v.string(), credential: v.string() });

/** `GET /link/home`, by the relay with the credential of the program at home. */
export const HomeAccess = v.object({ id: v.string() });
export type HomeAccess = v.InferOutput<typeof HomeAccess>;
/** `GET /api/v1/link/homes`, by an app, and by the relay with that app's token. */
export const LinkAccess = v.object({
  origin: v.string(),
  /** When the token ends, in seconds. */
  expiresAt: v.number(),
  homes: v.array(v.object({ id: v.string(), name: v.string(), online: v.boolean() })),
});
export type LinkAccess = v.InferOutput<typeof LinkAccess>;

// --- the relay ------------------------------------------------------------------------------------------------------

/** An app's first message, as text. Everything binary after it goes to the program at home, unread. */
export const AppHello = v.object({ token: v.string(), home: v.string() });
/** Before the token ends, the app sends a fresh one. */
export const AppToken = v.object({ token: v.string() });
/** The first message of the program at home. */
export const HomeHello = v.object({ credential: v.string() });
export const relayReady = '{"ok":true}';

export const RelayClose = {
  /** Nothing to do but sign in again, or, at home, set up the home link again. */
  refused: 4401,
  notYours: 4403,
  offline: 4404,
  /** Another line with the same credential has taken over. */
  replaced: 4409,
  tooMuch: 4413,
  tooMany: 4429,
} as const;

/** Between relay and home, before each message: what it is (1 byte) and which connection (4 bytes). */
export const Relay = { OPENED: 1, DATA: 2, CLOSED: 3 } as const;
export const relayHeaderBytes = 5;

export function packRelay(kind: number, connection: number, content?: Uint8Array): Uint8Array {
  const message = new Uint8Array(relayHeaderBytes + (content?.length ?? 0));
  const view = new DataView(message.buffer);
  view.setUint8(0, kind);
  view.setUint32(1, connection);
  if (content) message.set(content, relayHeaderBytes);
  return message;
}

export function unpackRelay(message: Uint8Array) {
  if (message.length < relayHeaderBytes) throw new Error('Not from the relay');
  const view = new DataView(message.buffer, message.byteOffset, message.byteLength);
  return {
    kind: view.getUint8(0),
    connection: view.getUint32(1),
    content: message.subarray(relayHeaderBytes),
  };
}
