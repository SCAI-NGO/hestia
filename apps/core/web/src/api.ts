// SPDX-License-Identifier: AGPL-3.0-only
import {
  type AppRef,
  ApprovalDetails,
  type ApproveRequest,
  ApproveResponse,
  AuthorizationRequest,
  AuthState,
  ConnectedApps,
  Homes,
  NewHomeResponse,
  type TargetRef,
  Targets,
} from 'hestia-protocol';
import { post, request } from 'hestia-ui';
import * as v from 'valibot';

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

/** Which addresses the person's apps may call through the proxy, and which they ask for. */
export async function readTargets(): Promise<Targets> {
  return v.parse(Targets, await (await request('/auth/targets')).json());
}

export async function approveTarget(target: TargetRef): Promise<void> {
  await post('/auth/targets/approve', target);
}

/** Refuses what an app asks for, or takes back what it was allowed. */
export async function endTarget(target: TargetRef): Promise<void> {
  await post('/auth/targets/end', target);
}
