// SPDX-License-Identifier: AGPL-3.0-only
import type { AuthState } from 'hestia-protocol';

const approvalPath = '/oauth/authorize';

export function isApprovalPage({ pathname }: Location): boolean {
  return pathname === approvalPath;
}

/** Where to go after signing in. Everything after the `?` is only a query, so the start decides alone. */
export function safeNext(next: string | null): string {
  return next?.startsWith(`${approvalPath}?`) ? next : '/';
}

/** The address this visit belongs at. The approval page someone came for goes along as `next`. */
export function addressFor(state: AuthState, { pathname, search }: Location): string {
  const isForm = pathname === '/setup' || pathname === '/sign-in';
  const next = safeNext(isForm ? new URLSearchParams(search).get('next') : pathname + search);
  if (state.signedIn) return isForm ? next : pathname + search;
  const form = state.needsSetup ? '/setup' : '/sign-in';
  return next === '/' ? form : `${form}?next=${encodeURIComponent(next)}`;
}
