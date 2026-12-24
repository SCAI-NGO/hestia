// SPDX-License-Identifier: AGPL-3.0-only

// What the program at home and its own pages say to each other. Only those two speak it, always in the same version.
import * as v from 'valibot';

export const shortestPassword = 12;

const id = v.pipe(v.string(), v.maxLength(100));
const text = v.pipe(v.string(), v.maxLength(5000));

export const SetUp = v.object({ code: text, password: text });
export const SignIn = v.object({ password: text });
export const NewPassword = v.object({ password: text, newPassword: text });
export const AskAfterRestart = v.object({ password: text, on: v.boolean() });
export const Connect = v.object({ code: text });
export const Ref = v.object({ id });
export const SaveService = v.object({
  /** Missing for a new one. */
  id: v.exactOptional(id),
  name: text,
  address: text,
  classes: v.pipe(v.array(text), v.maxLength(10)),
  /** Without `value` the one that is kept stays. Without `header` there is none. */
  header: v.exactOptional(v.object({ name: text, value: v.exactOptional(text) })),
});
export type SaveService = v.InferOutput<typeof SaveService>;
export const NewLink = v.object({ name: text, services: v.array(id) });
export const LinkTarget = v.object({ id, origin: text });
export const LinkServices = v.object({ id, services: v.array(id) });

/** Red: a protection was switched off. Amber: a default that could be stricter. */
export interface SecurityNote {
  id: 'plain_http' | 'proxy_any' | 'keys_readable' | 'plain_service';
  degree: 'red' | 'amber';
  /** The apps or services it is about. The pages know the words for the rest. */
  names?: string[];
}

/** `replaced`: another program came with the same credential, so somebody has copied this one's folder. */
export type LineState = 'none' | 'locked' | 'offline' | 'online' | 'refused' | 'replaced';

/** What everybody may know who opens the pages. */
export interface State {
  needsSetup: boolean;
  signedIn: boolean;
  /** After a restart: nothing works before somebody signs in. */
  locked: boolean;
}

/** What only the signed-in person sees. No key is ever in it. */
export interface Overview {
  home: { name: string; server: string } | null;
  line: LineState;
  services: { id: string; name: string; address: string; classes: string[]; header?: string }[];
  /** They come from a configuration file and can only be changed there. */
  servicesAreFixed: boolean;
  links: {
    id: string;
    name: string;
    services: string[];
    /** May call any public address. */
    any: boolean;
    targets: { origin: string; approved: boolean }[];
    /** Since this program started. `last` in milliseconds. */
    usage?: { last: number; bytes: number; connections: number };
  }[];
  notes: SecurityNote[];
  asksAfterRestart: boolean;
  /** To compare with what the browser shows. */
  fingerprint: string;
  /** Here `localhost` is the container itself. */
  inContainer: boolean;
}

export interface NewLinkCode {
  code: string;
}
/** What a test of a service found. The pages have the words for it. */
export type Finding =
  /** It works. */
  | { found: 'answers' }
  | { found: 'ollama'; version: string }
  | { found: 'openai'; count: number }
  | { found: 'mcp'; name: string }
  /** It does not. */
  | { found: 'bad_address' | 'key_refused' | 'key_missing' | 'no_answer' }
  | { found: 'not_ollama' | 'not_openai' | 'not_mcp' }
  | { found: 'elsewhere'; address: string }
  /** `container`: the address means the container itself. `far`: it is on another computer. */
  | { found: 'nothing' | 'nothing_container' | 'nothing_far'; host: string };

export interface Tested {
  works: boolean;
  findings: Finding[];
}

/** What signing in gives the page, to be sent as `passHeader`. Only with the cookie it opens anything. */
export interface SignedIn {
  pass: string;
}
export const passHeader = 'X-Hestia-Home-Pass';
