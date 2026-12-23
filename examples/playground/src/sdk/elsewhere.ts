// SPDX-License-Identifier: Apache-2.0
import type { Hestia, Home, ProxyRoute, Service } from 'hestia-client';

export interface Elsewhere {
  readonly homes: readonly Home[];
  /** What this app may use at home, of all kinds. A real app names the classes it can speak with. */
  readonly services: readonly Service[];
  /** Who can make calls to the internet for this app. */
  readonly routes: readonly ProxyRoute[];
}

export async function findOut(hestia: Hestia): Promise<Elsewhere> {
  const routes = await hestia.proxy.routes();
  // A server can have its home links switched off.
  const homes = await hestia.link.homes().catch(() => []);
  const reachable = homes.some(({ linked, online }) => linked && online);
  return { homes, routes, services: reachable ? await hestia.services() : [] };
}

/** `code` is what the program at home shows under "Link an app". */
export async function linkHome(hestia: Hestia, code: string): Promise<string> {
  const home = await hestia.link.add(code);
  return `Linked with ${home.name}, on all your devices.`;
}

/**
 * A request to a service at home. `service.fetch` is a `fetch` as any other, so libraries take it as well:
 * `new OpenAI({ baseURL: service.url + '/v1', fetch: service.fetch, apiKey: 'none' })`.
 */
export const askService = (service: Service, path: string): Promise<string> =>
  read(service.fetch(new URL(path, service.url)));

/** An address that refuses calls from a page. The person has to allow it once; `ask` puts the question to them. */
export async function askInternet(hestia: Hestia, address: string): Promise<string> {
  if ((await hestia.proxy.ask(new URL(address).origin)) === 'waiting') {
    return 'It waits for you: allow the address in your account in Hestia, or at home if your computer makes the calls. Then try again.';
  }
  return read(hestia.proxy.fetch(address));
}

const mostShown = 2000;

/** The beginning of an answer, for the page. An app that shows words as they come reads `body` piece by piece. */
async function read(answering: Promise<Response>): Promise<string> {
  const answer = await answering;
  const text = await answer.text();
  return `${answer.status}\n${text.slice(0, mostShown)}`;
}
