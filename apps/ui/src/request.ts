// SPDX-License-Identifier: AGPL-3.0-only
import { ErrorBody } from 'hestia-protocol';
import * as v from 'valibot';

/** Why something did not work: `code` for the page, `message` for the person. */
export class Failure extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** What to tell the person. An error nobody expected goes to the console, as its message is not for them. */
export function asFailure(error: unknown): Failure {
  if (error instanceof Failure) return error;
  console.error(error);
  return new Failure('internal', 'Something went wrong. Reload the page and try again.');
}

export async function request(path: string, init?: RequestInit): Promise<Response> {
  let response: Response;
  try {
    const answer = await fetch(path, init);
    // Here and not later: one that breaks off is no answer, such as when the person leaves the page.
    response = new Response((await answer.text()) || null, answer);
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
