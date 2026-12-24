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

/**
 * An address that refuses calls from a page. `route` says who calls it, `hestia` or the ID of a linked home: the app
 * names it for each call. The person has to allow the address once for each route; `ask` puts the question to them.
 * Libraries take `hestia.proxy.via(route).fetch` as well.
 */
export async function askInternet(hestia: Hestia, route: string, address: string): Promise<string> {
  const { ask, fetch } = hestia.proxy.via(route);
  if ((await ask(new URL(address).origin)) === 'waiting') {
    const where = route === 'hestia' ? 'in your account in Hestia' : 'on the pages at home';
    return `It waits for you: allow the address ${where}. Then try again.`;
  }
  return read(fetch(address));
}

const mostShown = 2000;

/** The beginning of an answer, for the page. An app that shows words as they come reads `body` piece by piece. */
async function read(answering: Promise<Response>): Promise<string> {
  const answer = await answering;
  const text = await answer.text();
  return `${answer.status}\n${text.slice(0, mostShown)}`;
}
