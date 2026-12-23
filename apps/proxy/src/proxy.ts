// SPDX-License-Identifier: AGPL-3.0-only

// After Chatsundere's (apps/proxy-service/src/routes/proxy.ts at 3c9a55b).
import { type Forwarder, NotAllowed, parseTarget, passBack, passOn } from 'hestia-net';
import { type ErrorBody, type ProxyAccess, proxyHeaders, proxyLimits } from 'hestia-protocol';
import type { Core, CoreAnswer } from './core.ts';

/** A call may outlive its token, and then nobody can ask any more whether it is still allowed. */
const longestMs = 3_600_000;
/** Of all apps together. */
const mostCalls = 2000;
const redirects = [301, 302, 303, 307, 308];

interface Call {
  readonly authorization: string;
  readonly grant: string;
  readonly expiresAt: number;
  readonly origin: string;
  readonly since: number;
  readonly abort: AbortController;
}

class TooLarge extends Error {}

/**
 * Makes calls for apps that their browser would refuse, since the target does not say that it may. It sees what
 * passes, and keeps and logs nothing of it: not even that there was a call.
 */
export class ProxyServer {
  readonly #core: Core;
  readonly #forwarder: Pick<Forwarder, 'forward'>;
  readonly #now: () => number;
  readonly #calls = new Set<Call>();

  constructor(core: Core, forwarder: Pick<Forwarder, 'forward'>, now: () => number = Date.now) {
    this.#core = core;
    this.#forwarder = forwarder;
    this.#now = now;
  }

  /** How many calls are under way. */
  get size(): number {
    return this.#calls.size;
  }

  /** For `Bun.serve`. */
  readonly fetch = async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url);
    if (pathname === '/healthz') return Response.json({ status: 'ok' });
    if (pathname !== '/api/v1/proxy') return new Response(null, { status: 404 });
    const origin = request.headers.get('Origin');
    let answer: CoreAnswer;
    try {
      const wanted = request.headers.get('Access-Control-Request-Method');
      if (request.method === 'OPTIONS' && wanted && origin) {
        return preflight(request, wanted, await this.#core.allows(origin));
      }
      answer = await this.#core.ask(request.headers.get(proxyHeaders.authorization), origin);
    } catch {
      return refuse(503, 'internal', 'Hestia is not ready. Try again in a moment.');
    }
    const response = answer.refusal ?? (await this.#answer(request, origin, answer.access));
    return finished(response, answer.allowedOrigin);
  };

  /** Every 30 seconds: ends what is no longer allowed. If core does not answer, everything stays for now. */
  async check(): Promise<void> {
    const now = this.#now();
    const tokens = new Set([...this.#calls].map(({ authorization }) => authorization));
    await Promise.all(
      [...tokens].map(async (authorization) => {
        const calls = this.#callsWith(authorization);
        for (const { since, abort } of calls) if (now - since >= longestMs) abort.abort();
        if (calls.every(({ expiresAt }) => expiresAt * 1000 <= now)) return;
        const answer = await this.#core.ask(authorization, null).catch(() => undefined);
        if (!answer) return;
        for (const { origin, abort } of calls) {
          if (!answer.access || !mayReach(answer.access, origin)) abort.abort();
        }
      }),
    );
  }

  readonly #callsWith = (authorization: string) =>
    [...this.#calls].filter((call) => call.authorization === authorization);

  async #answer(
    request: Request,
    origin: string | null,
    access: ProxyAccess | undefined,
  ): Promise<Response> {
    if (!access) return refuse(503, 'internal', 'Hestia is not ready. Try again in a moment.');
    const { headers, method } = request;
    // Programs that are no browsers do not name an origin. In a browser, nobody can leave it out.
    if (origin !== null && origin !== access.origin) {
      return refuse(403, 'wrong_origin', 'This access belongs to another app.');
    }
    const target = parseTarget(headers.get(proxyHeaders.target) ?? '');
    if (!target || method === 'CONNECT' || method === 'TRACE') {
      return refuse(
        400,
        'bad_target',
        `${proxyHeaders.target} must be an address with https://, and the method an ordinary one.`,
      );
    }
    if (!mayReach(access, target.origin)) {
      return refuse(
        403,
        'target_not_approved',
        'This app may not reach this address yet. It has to ask first, and you allow it in Hestia.',
      );
    }
    const length = headers.get('Content-Length');
    if (Number(length) > proxyLimits.bodyBytes) return tooLarge();
    const authorization = headers.get(proxyHeaders.authorization) ?? '';
    if (
      // Not by the token: an app gets a fresh one whenever it likes.
      [...this.#calls].filter(({ grant }) => grant === access.grant).length >= proxyLimits.calls ||
      this.#calls.size >= mostCalls
    ) {
      return refuse(429, 'too_many_requests', 'Too many requests at the same time.', {
        'Retry-After': '5',
      });
    }

    const abort = new AbortController();
    const call: Call = {
      authorization,
      grant: access.grant,
      expiresAt: access.expiresAt,
      origin: target.origin,
      since: this.#now(),
      abort,
    };
    this.#calls.add(call);
    const over = () => void this.#calls.delete(call);
    abort.signal.addEventListener('abort', over);
    request.signal.addEventListener('abort', () => abort.abort());
    if (request.signal.aborted) abort.abort();
    let isTooLarge = false;
    try {
      const passed = passOn(headers);
      if (length !== null && request.body) passed.set('Content-Length', length);
      const answer = await this.#forwarder.forward({
        url: target.url,
        method,
        headers: passed,
        body:
          request.body &&
          limited(request.body, proxyLimits.bodyBytes, () => {
            isTooLarge = true;
            abort.abort();
          }),
        signal: abort.signal,
      });
      // Nothing a browser could be given.
      if (answer.status < 200 || answer.status > 599) throw new Error('Not an answer');
      if (!answer.body) over();
      return new Response(answer.body && watched(answer.body, over), {
        status: redirects.includes(answer.status) ? 300 : answer.status,
        headers: [...passBack(answer.headers), [proxyHeaders.status, String(answer.status)]],
      });
    } catch (error) {
      // Also ends what the target may still be sending.
      abort.abort();
      if (isTooLarge) return tooLarge();
      // Nothing of the error itself: it could have the address in it.
      return error instanceof NotAllowed
        ? refuse(403, 'target_blocked', 'This address is not on the internet.')
        : refuse(502, 'target_unreachable', 'The address does not answer.');
    }
  }
}

const mayReach = ({ any, targets }: ProxyAccess, origin: string) =>
  any || targets.some((target) => target.approved && target.origin === origin);

const tooLarge = () => refuse(413, 'too_large', 'A request can hold 64 MiB at most.');

function refuse(
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {},
): Response {
  const body: ErrorBody = { error: { code, message } };
  return Response.json(body, { status, headers });
}

/** What every answer has, whoever it comes from. It is read by the app that asked and by nobody and nothing else. */
function finished(response: Response, allowedOrigin: string | null): Response {
  const headers = new Headers(response.headers);
  // To the browser every target has the same address, so it must not keep the answer of one for the next.
  headers.set('Cache-Control', 'no-store');
  headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Vary', 'Origin');
  if (allowedOrigin) {
    headers.set('Access-Control-Allow-Origin', allowedOrigin);
    headers.set('Access-Control-Expose-Headers', '*');
  }
  return new Response(response.body, { status: response.status, headers });
}

function preflight(request: Request, method: string, allowedOrigin: string | null): Response {
  const headers = new Headers({ Vary: 'Origin' });
  if (allowedOrigin) {
    headers.set('Access-Control-Allow-Origin', allowedOrigin);
    headers.set('Access-Control-Allow-Methods', method);
    // The target may want any header, and what must not get there is taken out on the way.
    const wanted = request.headers.get('Access-Control-Request-Headers');
    if (wanted) headers.set('Access-Control-Allow-Headers', wanted);
    headers.set('Access-Control-Max-Age', '600');
  }
  return new Response(null, { status: 204, headers });
}

type Bytes = Uint8Array<ArrayBuffer>;

/** Passes the body on up to `most` bytes. */
function limited(body: ReadableStream<Bytes>, most: number, tooMuch: () => void) {
  let left = most;
  return body.pipeThrough(
    new TransformStream<Bytes, Bytes>({
      transform(chunk, controller) {
        left -= chunk.byteLength;
        if (left >= 0) return controller.enqueue(chunk);
        tooMuch();
        controller.error(new TooLarge());
      },
    }),
  );
}

/** Calls `over` once the last piece has gone, or nobody wants it any more. */
function watched(body: ReadableStream<Bytes>, over: () => void): ReadableStream<Bytes> {
  const reader = body.getReader();
  return new ReadableStream<Bytes>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (!done) return controller.enqueue(value);
        controller.close();
      } catch {
        // Bun writes it to the log, and the one it gives has the whole address in it.
        controller.error(new Error('The answer broke off'));
      }
      over();
    },
    cancel(reason) {
      over();
      return reader.cancel(reason);
    },
  });
}
