// SPDX-License-Identifier: AGPL-3.0-only
import { AuthState, ErrorBody } from 'hestia-protocol';
import * as v from 'valibot';

/** Why something did not work: `code` for the page, `message` for the person. */
export class Failure extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new Failure('unreachable', 'The server cannot be reached. Try again in a moment.');
  }
  if (response.ok) return response;
  // A proxy in front answers in its own words when the server is down.
  const body = v.safeParse(ErrorBody, await response.json().catch(() => undefined));
  if (body.success) throw new Failure(body.output.error.code, body.output.error.message);
  throw new Failure('unreachable', 'The server did not answer as expected. Try again in a moment.');
}

export function post(path: string, body: object = {}): Promise<Response> {
  return request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export async function readState(): Promise<AuthState> {
  return v.parse(AuthState, await (await request('/auth/state')).json());
}

export async function signOut(): Promise<void> {
  await post('/auth/logout');
}
