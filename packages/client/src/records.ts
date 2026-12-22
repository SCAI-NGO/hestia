// SPDX-License-Identifier: Apache-2.0
import {
  BatchResponse,
  ErrorBody,
  type GetRequest,
  GetResponse,
  limits,
  requestBytes,
  type WriteItem,
} from 'hestia-protocol';
import * as v from 'valibot';
import { HestiaError, type Send, shown } from './http.ts';
import type { OAuth, Tokens } from './oauth.ts';

/** Several megabytes over a slow line take their time. The server waits as long: `idleTimeout` in apps/core/src/main.ts. */
const timeoutMs = 120_000;

export interface Records {
  /** Writes all items or none, at most `limits.batchItems`. A conflict is among the results, not an error. */
  write(items: WriteItem[]): Promise<BatchResponse>;
  /** The records in the order asked, null for those the server does not have. At most `limits.batchItems`. */
  get(refs: GetRequest['records']): Promise<GetResponse>;
}

const tooLarge = (reason = 'This is too much at once.', status?: number) =>
  new HestiaError('too_large', reason, status);
const senseless = (status?: number) =>
  new HestiaError('refused', 'The server gave an answer that makes no sense.', status);

export function recordsOf(oauth: OAuth, send: Send): Records {
  const call = async <const S extends v.GenericSchema>(
    name: string,
    content: unknown,
    items: number,
    schema: S,
    expected: readonly number[],
  ): Promise<v.InferOutput<S>> => {
    if (items > limits.batchItems) throw tooLarge();
    const body = JSON.stringify(content);
    // Not left to the server: a proxy before it may be the one to refuse. A browser hides such an answer from the app,
    // which would then take the server for unreachable and try again for ever.
    if (new TextEncoder().encode(body).length > requestBytes) throw tooLarge();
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
      throw senseless(status);
    }
    const error = v.safeParse(ErrorBody, json);
    const reason = error.success ? shown(error.output.error.message) : undefined;
    if (status === 413) throw tooLarge(reason, status);
    throw new HestiaError('refused', reason ?? 'The server refused the request.', status);
  };

  return {
    async write(items) {
      const answer = await call('batch', { items }, items.length, BatchResponse, [200, 409]);
      if (answer.results.length !== items.length) throw senseless();
      return answer;
    },
    async get(refs) {
      const answer = await call('get', { records: refs }, refs.length, GetResponse, [200]);
      const fits = (record: GetResponse['records'][number], i: number) =>
        !record || (record.collection === refs[i]?.collection && record.id === refs[i]?.id);
      if (answer.records.length !== refs.length || !answer.records.every(fits)) throw senseless();
      return answer;
    },
  };
}
