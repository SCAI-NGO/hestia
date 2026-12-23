// SPDX-License-Identifier: Apache-2.0
import {
  EnvelopeLabel,
  type EnvelopeRequest,
  EnvelopeResult,
  EnvelopesResponse,
  envelopeLimits,
  KeyEnvelope,
} from 'hestia-protocol';
import * as v from 'valibot';
import { type Api, read, senseless, tooLarge } from './api.ts';
import { HestiaError } from './http.ts';

/** Small packages for wrapped keys. The server reads their labels, never what is inside. */
export interface Envelopes {
  /** All of them, without their content, by label. */
  list(): Promise<EnvelopesResponse['envelopes']>;
  /** Null if there is none, or if it has expired. */
  get(label: string): Promise<KeyEnvelope | null>;
  /**
   * Writes one if `base` is still its revision, 0 for a new one. A conflict is an answer, not an error. It ends by the server's
   * clock, `expiresIn` seconds from now.
   */
  put(label: string, content: EnvelopeRequest): Promise<EnvelopeResult>;
  /** No error if there is none. */
  delete(label: string): Promise<void>;
}

export function envelopesOf(api: Api): Envelopes {
  const pathOf = (label: string) => {
    // In the address, "../records" would lead elsewhere.
    if (!v.is(EnvelopeLabel, label)) {
      throw new HestiaError('refused', 'This is not a label for a key envelope.');
    }
    return `/envelopes/${label}`;
  };
  return {
    list: async () =>
      (await read(await api('/envelopes', { method: 'GET' }), EnvelopesResponse)).envelopes,
    async get(label) {
      const answer = await api(pathOf(label), { method: 'GET' }, [200, 404]);
      if (answer.status === 404) return null;
      const envelope = await read(answer, KeyEnvelope);
      if (envelope.label !== label) throw senseless();
      return envelope;
    },
    async put(label, content) {
      const path = pathOf(label);
      if ((content.body.length * 3) / 4 > envelopeLimits.bodyBytes + 1) throw tooLarge();
      const headers = { 'Content-Type': 'application/json' };
      const body = JSON.stringify(content);
      return read(await api(path, { method: 'PUT', headers, body }, [200, 409]), EnvelopeResult);
    },
    async delete(label) {
      await api(pathOf(label), { method: 'DELETE' }, [204]);
    },
  };
}
