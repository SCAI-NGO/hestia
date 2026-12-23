// SPDX-License-Identifier: AGPL-3.0-only
import {
  type AppRef,
  ApprovalDetails,
  type ApproveRequest,
  ApproveResponse,
  AuthorizationRequest,
  AuthState,
  ConnectedApps,
  ErrorBody,
  Homes,
  NewHomeResponse,
} from 'hestia-protocol';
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

/** What an app asks for. `query` is the approval page's own, unchanged. */
export async function readRequest(query: string): Promise<ApprovalDetails> {
  return v.parse(ApprovalDetails, await (await request(`/oauth/request${query}`)).json());
}

/** Answers the app's request and returns where the browser has to go. `otherOrigins` is what the person was shown. */
export async function sendDecision(
  query: string,
  approve: boolean,
  otherOrigins: string[],
): Promise<string> {
  const asked = v.parse(AuthorizationRequest, Object.fromEntries(new URLSearchParams(query)));
  const decision: ApproveRequest = { ...asked, approve, otherOrigins };
  return v.parse(ApproveResponse, await (await post('/oauth/approve', decision)).json()).redirect;
}

export async function signOut(): Promise<void> {
  await post('/auth/logout');
}

/** The apps the person has let in. */
export async function readApps(): Promise<ConnectedApps['apps']> {
  return v.parse(ConnectedApps, await (await request('/auth/apps')).json()).apps;
}

export async function removeApp({ origin, domain }: AppRef): Promise<void> {
  await post('/auth/apps/end', { origin, domain });
}

/** The person's home links. */
export async function readHomes(): Promise<Homes['homes']> {
  return v.parse(Homes, await (await request('/auth/homes')).json()).homes;
}

export async function addHome(name: string) {
  return v.parse(NewHomeResponse, await (await post('/auth/homes', { name })).json());
}

export async function removeHome(id: string): Promise<void> {
  await post('/auth/homes/end', { id });
}
