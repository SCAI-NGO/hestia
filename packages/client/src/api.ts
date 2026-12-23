// SPDX-License-Identifier: Apache-2.0
import { ErrorBody } from 'hestia-protocol';
import * as v from 'valibot';
import { HestiaError, type Request, type Send, shown } from './http.ts';
import type { OAuth, Tokens } from './oauth.ts';

/** Several megabytes over a slow line take their time. The server waits as long: `idleTimeout` in apps/core/src/main.ts. */
const timeoutMs = 120_000;

export const tooLarge = (reason = 'This is too much at once.', status?: number) =>
  new HestiaError('too_large', reason, status);

export const senseless = (status?: number) =>
  new HestiaError('refused', 'The server gave an answer that makes no sense.', status);

/** Sends a request to a path under the API, with the access. Gives the answer if its status is `expected`. */
export type Api = (
  path: string,
  request: Request,
  expected?: readonly number[],
) => Promise<Response>;

export function apiOf(oauth: OAuth, send: Send): Api {
  return async (path, request, expected = [200]) => {
    const attempt = async ({ accessToken }: Tokens) =>
      send((await oauth.server()).api + path, {
        timeoutMs,
        ...request,
        headers: { ...request.headers, Authorization: `Bearer ${accessToken}` },
      });
    const tokens = await oauth.access();
    let answer = await attempt(tokens);
    // Ended early, or this device's clock is behind. Once only: a new token that is refused as well stays refused.
    if (answer.status === 401) answer = await attempt(await oauth.renew(tokens));

    const { status } = answer;
    if (expected.includes(status)) return answer;
    const error = v.safeParse(ErrorBody, await answer.json().catch(() => undefined));
    const reason = error.success ? shown(error.output.error.message) : undefined;
    if (status === 413) throw tooLarge(reason, status);
    if (status === 507) {
      throw new HestiaError('full', reason ?? 'There is no room left on the server.', status);
    }
    throw new HestiaError('refused', reason ?? 'The server refused the request.', status);
  };
}

/** The JSON of an answer in the form it must have. */
export async function read<const S extends v.GenericSchema>(
  answer: Response,
  schema: S,
): Promise<v.InferOutput<S>> {
  const result = v.safeParse(schema, await answer.json().catch(() => undefined));
  if (!result.success) throw senseless(answer.status);
  return result.output;
}
