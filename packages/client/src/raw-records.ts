// SPDX-License-Identifier: Apache-2.0
import {
  BatchResponse,
  ChangesResponse,
  type GetRequest,
  GetResponse,
  HeadsResponse,
  limits,
  requestBytes,
  type WriteItem,
} from 'hestia-protocol';
import { type Api, read, senseless, tooLarge } from './api.ts';

/** The records as the server has them, encrypted. */
export interface RawRecords {
  /**
   * Writes all items or none, at most `limits.batchItems`. With `mode: 'each'`, for bulk uploads, it writes those that
   * are not in conflict. A conflict is among the results, not an error.
   */
  write(items: WriteItem[], options?: { mode?: 'all' | 'each' }): Promise<BatchResponse>;
  /** The records in the order asked, null for those the server does not have. At most `limits.batchItems`. */
  get(refs: GetRequest['records']): Promise<GetResponse>;
  /**
   * One page of what has changed since the cursor `since`, 0 for everything. Keep `next` as the new cursor once the
   * page is dealt with, and go on while `more`. A cursor belongs to its `epoch`: with another one, start again at 0.
   */
  changes(options: { since: number; bodies?: true }): Promise<ChangesResponse>;
  /** Without `envelope` and `body`: `get` fetches what the device lacks. */
  changes(options: { since: number; bodies: false }): Promise<HeadsResponse>;
}

export function rawRecordsOf(api: Api): RawRecords {
  const post = async (name: string, content: object, items: number, expected: number[]) => {
    if (items > limits.batchItems) throw tooLarge();
    const body = JSON.stringify(content);
    // Not left to the server: a proxy before it may be the one to refuse. A browser hides such an answer from the app,
    // which would then take the server for unreachable and try again for ever.
    if (new TextEncoder().encode(body).length > requestBytes) throw tooLarge();
    const headers = { 'Content-Type': 'application/json' };
    return api(`/records/${name}`, { method: 'POST', headers, body }, expected);
  };

  async function changes(options: { since: number; bodies?: true }): Promise<ChangesResponse>;
  async function changes(options: { since: number; bodies: false }): Promise<HeadsResponse>;
  async function changes({ since, bodies = true }: { since: number; bodies?: boolean }) {
    const answer = await api(`/records/changes?since=${since}&bodies=${bodies}`, { method: 'GET' });
    const page = await read(answer, bodies ? ChangesResponse : HeadsResponse);
    // Taken on trust, a wrong cursor would make this device skip records for good, or ask for ever.
    let last = since;
    for (const { seq } of page.records) {
      if (seq <= last) throw senseless();
      last = seq;
    }
    if (page.next !== last || (page.more && page.records.length === 0)) throw senseless();
    return page;
  }

  return {
    async write(items, { mode = 'all' } = {}) {
      const answer = await read(
        await post('batch', mode === 'all' ? { items } : { items, mode }, items.length, [200, 409]),
        BatchResponse,
      );
      if (answer.results.length !== items.length) throw senseless();
      return answer;
    },
    async get(refs) {
      const answer = await read(
        await post('get', { records: refs }, refs.length, [200]),
        GetResponse,
      );
      const fits = (record: GetResponse['records'][number], i: number) =>
        !record || (record.collection === refs[i]?.collection && record.id === refs[i]?.id);
      if (answer.records.length !== refs.length || !answer.records.every(fits)) throw senseless();
      return answer;
    },
    changes,
  };
}
