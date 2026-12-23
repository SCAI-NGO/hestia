// SPDX-License-Identifier: AGPL-3.0-only
import type { AuthState } from 'hestia-protocol';

const approvalPath = '/oauth/authorize';

const peoplePath = '/people';
const joinPath = '/join';

export const isPeoplePage = ({ pathname }: Location) => pathname === peoplePath;
export const isJoinPage = ({ pathname }: Location) => pathname === joinPath;

export function isApprovalPage({ pathname }: Location): boolean {
  return pathname === approvalPath;
}

/** Where to go after signing in. Everything after the `?` is only a query, so the start decides alone. */
export function safeNext(next: string | null): string {
  return next === peoplePath || next?.startsWith(`${approvalPath}?`) ? next : '/';
}

/** The address this visit belongs at. The approval page someone came for goes along as `next`. */
export function addressFor(state: AuthState, { pathname, search, hash }: Location): string {
  // With its secret, so that a reload finds it again. Without an account there are no invitations.
  if (pathname === joinPath && !state.needsSetup) return pathname + hash;
  if (pathname === peoplePath && state.signedIn && !state.managesPeople) return '/';
  const isForm = pathname === '/setup' || pathname === '/sign-in';
  const next = safeNext(isForm ? new URLSearchParams(search).get('next') : pathname + search);
  if (state.signedIn) return isForm ? next : pathname + search;
  const form = state.needsSetup ? '/setup' : '/sign-in';
  return next === '/' ? form : `${form}?next=${encodeURIComponent(next)}`;
}
