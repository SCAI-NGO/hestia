// SPDX-License-Identifier: Apache-2.0
import {
  type TargetAnswer as Answer,
  ErrorBody,
  Frame,
  proxyHeaders,
  type Scope,
  TargetAnswer,
  writeJson,
} from 'hestia-protocol';
import * as v from 'valibot';
import { type Api, read } from './api.ts';
import { HestiaError, shown } from './http.ts';
import { notLinked } from './link/connection.ts';
import {
  Call,
  fetchBy,
  notApproved,
  type Outgoing,
  opened,
  responseFrom,
  unlessAborted,
} from './link/fetch.ts';
import { askAt, type linkOf } from './link/links.ts';
import type { OAuth, Tokens } from './oauth.ts';

/** Who can make the calls. */
export interface ProxyRoute {
  /** `hestia`, or the ID of a home. */
  readonly id: string;
  readonly name: string;
  /** Whether it sees what passes, the keys for the addresses included. True for Hestia, never for a home. */
  readonly readsTraffic: boolean;
  readonly online: boolean;
  readonly chosen: boolean;
}

export interface CorsProxy {
  /** Hestia, if the app has the right `proxy` and the server offers it, and every home the app is linked with. */
  routes(): Promise<ProxyRoute[]>;
  /**
   * Chooses one, for all of the person's devices. Until then it is the first home that was linked, or else Hestia.
   * Nothing but this call changes it: if the chosen home is away, `fetch` fails with `home_offline`.
   */
  use(id: string): Promise<void>;
  /**
   * Asks the person to allow an address such as `https://api.example.com`: in their account in Hestia, or on the pages
   * of the program at home. `waiting` until they do; asking again does no harm. Each route has a list of its own.
   */
  ask(origin: string): Promise<'approved' | 'waiting'>;
  /** Works as the standard one, for `https://` addresses the person has allowed. */
  readonly fetch: typeof fetch;
}

const hestia = 'hestia';

export interface ProxyParts {
  readonly api: Api;
  readonly oauth: OAuth;
  readonly scopes: readonly Scope[];
  readonly homes: ReturnType<typeof linkOf>;
  readonly fetchWith: (url: string, init: RequestInit) => Promise<Response>;
}

export function proxyOf({ api, oauth, scopes, homes, fetchWith }: ProxyParts): CorsProxy {
  const isOffered = async () =>
    scopes.includes('proxy') && (await oauth.server()).features.includes('proxy');
  const linked = async () =>
    scopes.includes('link') ? (await homes.link.homes()).filter((home) => home.linked) : [];

  const throughHome = async (home: string, request: Outgoing): Promise<Response> => {
    const { method, url, headers, body, signal } = request;
    const connection = await unlessAborted(homes.connect(home), signal);
    const open = opened({ method, url, headers });
    return new Call(connection, new URL(url).origin, signal).run(
      Frame.TARGET_OPEN,
      open,
      body,
      url,
    );
  };

  const throughHestia = async (request: Outgoing): Promise<Response> => {
    const { method, url, body, signal } = request;
    if (!(await isOffered())) {
      throw new HestiaError(
        'refused',
        'This app has nobody to make this call. Link it with your computer at home.',
      );
    }
    const attempt = async ({ accessToken }: Tokens): Promise<Response> => {
      const headers = new Headers(request.headers);
      headers.set(proxyHeaders.target, url);
      headers.set(proxyHeaders.authorization, `Bearer ${accessToken}`);
      const address = `${(await oauth.server()).api}/proxy`;
      try {
        return await fetchWith(address, {
          method,
          headers,
          body: body ?? null,
          signal,
          // Hestia never sends anyone elsewhere, and the token must not go there.
          redirect: 'error',
          credentials: 'omit',
          cache: 'no-store',
        });
      } catch {
        signal.throwIfAborted();
        throw new HestiaError('unreachable', 'The server cannot be reached.');
      }
    };
    const isOwn = (answer: Response) => !answer.headers.has(proxyHeaders.status);
    const tokens = await oauth.access();
    let answer = await attempt(tokens);
    if (isOwn(answer) && answer.status === 401) answer = await attempt(await oauth.renew(tokens));
    if (isOwn(answer)) throw await refusalOf(answer, new URL(url).origin);

    const headers = new Headers(answer.headers);
    const status = Number(headers.get(proxyHeaders.status));
    headers.delete(proxyHeaders.status);
    if (!(status >= 200 && status <= 599)) {
      throw new HestiaError('unreachable', 'The address gave an answer that makes no sense.');
    }
    return responseFrom(url, answer.body, { status, headers });
  };

  return {
    async routes() {
      const [all, offered, route = hestia] = await Promise.all([
        linked(),
        isOffered(),
        homes.route(),
      ]);
      return [
        ...all.map(({ id, name, online }) => ({ id, name, readsTraffic: false, online })),
        ...(offered ? [{ id: hestia, name: 'Hestia', readsTraffic: true, online: true }] : []),
      ].map((one) => ({ ...one, chosen: one.id === route }));
    },

    async use(id) {
      if (id === hestia && !(await isOffered())) {
        throw new HestiaError('refused', 'Hestia makes no calls for this app.');
      }
      if (id !== hestia && !(await linked()).some((home) => home.id === id)) throw notLinked();
      await homes.choose(id);
    },

    async ask(origin): Promise<Answer['status']> {
      const route = (await homes.route()) ?? hestia;
      if (route !== hestia) {
        const connection = await homes.connect(route);
        const question = writeJson({ origin });
        return (await askAt(connection, Frame.TARGET_ASK, question, TargetAnswer)).status;
      }
      const answer = await api('/proxy/targets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origin }),
      });
      return (await read(answer, TargetAnswer)).status;
    },

    fetch: fetchBy({
      name: 'The address',
      async send(request) {
        if (new URL(request.url).protocol !== 'https:') {
          throw new HestiaError('refused', 'Only addresses with https:// can be called.');
        }
        // Asked each time. A device that remembers would go on with Hestia after another one has chosen the home.
        const route = (await unlessAborted(homes.route(), request.signal)) ?? hestia;
        return route === hestia ? throughHestia(request) : throughHome(route, request);
      },
      next(place, from) {
        const next = URL.canParse(place, from) ? new URL(place, from) : null;
        if (next) next.hash = '';
        return next?.href ?? null;
      },
    }),
  };
}

/** Why Hestia itself has said no. */
async function refusalOf(answer: Response, origin: string): Promise<HestiaError> {
  const { status } = answer;
  const body = v.safeParse(ErrorBody, await answer.json().catch(() => undefined));
  const { code, message } = body.success ? body.output.error : { code: '', message: undefined };
  if (code === 'target_not_approved') return notApproved(origin);
  if (code === 'target_unreachable') {
    return new HestiaError('unreachable', `${origin} does not answer.`, status);
  }
  const reason = shown(message);
  if (status === 413) return new HestiaError('too_large', reason ?? 'This is too much.', status);
  if (status >= 500) {
    return new HestiaError('unreachable', 'The server is not working at the moment.', status);
  }
  return new HestiaError('refused', reason ?? 'The server refused the request.', status);
}
