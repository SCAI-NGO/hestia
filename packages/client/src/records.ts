// SPDX-License-Identifier: Apache-2.0
import {
  BatchResponse,
  ErrorBody,
  type GetRequest,
  GetResponse,
  type WriteItem,
} from 'hestia-protocol';
import * as v from 'valibot';
import { HestiaError, type Send, shown } from './http.ts';
import type { OAuth, Tokens } from './oauth.ts';

/** Several megabytes over a slow line take their time. */
const timeoutMs = 120_000;

export interface Records {
  /** Writes all items or none. A conflict is among the results, not an error. */
  write(items: WriteItem[]): Promise<BatchResponse>;
  /** The records in the order asked, null for those the server does not have. */
  get(refs: GetRequest['records']): Promise<GetResponse>;
}

export function recordsOf(oauth: OAuth, send: Send): Records {
  const call = async <const S extends v.GenericSchema>(
    name: string,
    content: unknown,
    schema: S,
    expected: readonly number[],
  ): Promise<v.InferOutput<S>> => {
    const body = JSON.stringify(content);
    const post = async ({ accessToken }: Tokens) =>
      send(`${(await oauth.server()).api}/records/${name}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body,
        timeoutMs,
      });
    const tokens = await oauth.access();
    let answer = await post(tokens);
    // Ended early, or this device's clock is behind. Once only: a new token that is refused as well stays refused.
    if (answer.status === 401) answer = await post(await oauth.renew(tokens));

    const { status } = answer;
    const json: unknown = await answer.json().catch(() => undefined);
    if (expected.includes(status)) {
      const result = v.safeParse(schema, json);
      if (result.success) return result.output;
      throw new HestiaError('refused', 'The server gave an answer that makes no sense.', status);
    }
    const error = v.safeParse(ErrorBody, json);
    const reason = error.success ? shown(error.output.error.message) : undefined;
    if (status === 413) {
      throw new HestiaError('too_large', reason ?? 'This is too much at once.', status);
    }
    throw new HestiaError('refused', reason ?? 'The server refused the request.', status);
  };

  return {
    write: (items) => call('batch', { items }, BatchResponse, [200, 409]),
    get: (records) => call('get', { records }, GetResponse, [200]),
  };
}
