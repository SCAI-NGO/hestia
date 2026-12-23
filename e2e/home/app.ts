// SPDX-License-Identifier: AGPL-3.0-only

// An app without a face: the tests call it by name. It has its own domain, and the rights `link` and `proxy`.
import './no-eval.ts';
import { createHestia, type Hestia } from 'hestia-client';
import { checks } from './clients.ts';

const server = new URL(location.href).searchParams.get('server') ?? sessionStorage.server;
// Hestia sends the person back without it.
sessionStorage.server = server;

const hestia: Hestia = createHestia({
  server,
  app: { name: 'Lamps', domain: 'example.lamps' },
  scopes: ['records', 'link', 'proxy'],
  collections: [],
});

const app = {
  hestia,
  checks,
  /** What Hestia answered to this page's sign-in. */
  signedIn: hestia.completeSignIn(),
};
export type App = typeof app;
declare global {
  interface Window {
    app: App;
  }
}
window.app = app;
