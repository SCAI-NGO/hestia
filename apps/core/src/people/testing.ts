// SPDX-License-Identifier: AGPL-3.0-only

// For tests only: an admin's browser, and that of somebody with a link.
import { client } from '@serenity-kit/opaque';
import {
  ConfirmResponse,
  InvitationLink,
  keyStretching,
  LoginStartResponse,
  type NewInvitation,
  People,
  type PersonChange,
  SetupStartResponse,
} from 'hestia-protocol';
import * as v from 'valibot';
import { password, type TestServer } from '../testing.ts';

/** The body of `confirm/finish`, ready to send. */
export async function prepareConfirm(server: TestServer, cookie: string, typed = password) {
  const { startLoginRequest, clientLoginState } = client.startLogin({ password: typed });
  const started = await server.post(
    '/auth/confirm/start',
    { startLoginRequest },
    { Cookie: cookie },
  );
  const { flowId, loginResponse } = v.parse(LoginStartResponse, await started.json());
  const finished = client.finishLogin({
    keyStretching,
    clientLoginState,
    loginResponse,
    password: typed,
  });
  const nothing = Buffer.alloc(64).toString('base64url');
  return { flowId, finishLoginRequest: finished?.finishLoginRequest ?? nothing };
}

export async function confirm(server: TestServer, cookie: string): Promise<string> {
  // Tests act faster than people type.
  server.time += 10_000;
  const body = await prepareConfirm(server, cookie);
  const answer = await server.post('/auth/confirm/finish', body, { Cookie: cookie });
  return v.parse(ConfirmResponse, await answer.json()).proof;
}

/** Something an admin does, with the password typed for it. */
export const act = async (server: TestServer, cookie: string, path: string, body: object) =>
  server.post(
    `/auth/people/${path}`,
    { proof: await confirm(server, cookie), ...body },
    { Cookie: cookie },
  );

const linkOf = async (response: Response) => {
  const { link, expiresAt } = v.parse(InvitationLink, await response.json());
  return { link, expiresAt, secret: link.split('#')[1] ?? '' };
};

export const invite = async (
  server: TestServer,
  cookie: string,
  more: Partial<Omit<NewInvitation, 'proof'>> = {},
) => linkOf(await act(server, cookie, 'invite', { role: 'member', days: 7, ...more }));

export const renew = async (server: TestServer, cookie: string, id: string) =>
  linkOf(await act(server, cookie, 'link', { id }));

export const change = (
  server: TestServer,
  cookie: string,
  id: string,
  change: PersonChange['change'],
) => act(server, cookie, 'change', { id, change });

export async function peopleFor(server: TestServer, cookie: string): Promise<People> {
  return v.parse(People, await (await server.get('/auth/people', { Cookie: cookie })).json());
}

export const idOf = async (server: TestServer, cookie: string, username: string) =>
  (await peopleFor(server, cookie)).people.find((person) => person.username === username)?.id ?? '';

export function startJoin(server: TestServer, secret: string, username: string, typed = password) {
  const { registrationRequest, clientRegistrationState } = client.startRegistration({
    password: typed,
  });
  const answer = server.post('/auth/join/start', { secret, username, registrationRequest });
  return { answer, clientRegistrationState };
}

/** The body of `join/finish`, ready to send. */
export async function prepareJoin(
  server: TestServer,
  secret: string,
  username: string,
  typed = password,
) {
  const { answer, clientRegistrationState } = startJoin(server, secret, username, typed);
  const { flowId, registrationResponse } = v.parse(SetupStartResponse, await (await answer).json());
  const { registrationRecord } = client.finishRegistration({
    keyStretching,
    password: typed,
    clientRegistrationState,
    registrationResponse,
  });
  return { flowId, registrationRecord };
}

/** Uses the link; the answer signs the person in. */
export const join = async (
  server: TestServer,
  secret: string,
  username: string,
  typed = password,
) => server.post('/auth/join/finish', await prepareJoin(server, secret, username, typed));
