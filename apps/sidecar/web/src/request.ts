// SPDX-License-Identifier: AGPL-3.0-only
import { passHeader, type SignedIn } from 'hestia-sidecar/src/wire.ts';
import { request as send } from 'hestia-ui';

/**
 * What signing in gave this page. Unlike the cookie, the browser keeps it from programs at other ports. It is worth
 * nothing without the cookie, which goes when the browser closes, so it may stay for other tabs.
 */
const place = 'hestia-home-pass';

export function request(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const pass = localStorage.getItem(place);
  if (pass) headers.set(passHeader, pass);
  return send(path, { ...init, headers });
}

export function post(path: string, body: object = {}): Promise<Response> {
  return request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** For whatever starts a session: setting up, signing in, a new password. */
export async function enter(path: string, body: object): Promise<void> {
  const { pass } = (await (await post(path, body)).json()) as SignedIn;
  localStorage.setItem(place, pass);
}

export async function leave(): Promise<void> {
  await post('/api/sign-out');
  localStorage.removeItem(place);
}
