// SPDX-License-Identifier: AGPL-3.0-only

// An app without a face: the tests call it by name. It has its own domain, and the rights `link` and `proxy`.
import './no-eval.ts';
import { createHestia, type Hestia, type HestiaOptions } from 'hestia-client';
import { checks } from './clients.ts';

const server = new URL(location.href).searchParams.get('server') ?? sessionStorage.server;
// Hestia sends the person back without it.
sessionStorage.server = server;

/** On the page `/strict`, which may use no WebAssembly, a worker does what needs it. See home.ts for the policies. */
function inWorker(): Pick<HestiaOptions, 'linkWorker' | 'stretch'> {
  const { trustedTypes } = window;
  const policy = trustedTypes?.createPolicy('lamps', {
    createScriptURL: (url: string) => {
      if (url !== '/worker.js') throw new TypeError(`Not a worker of this app: ${url}`);
      return url;
    },
  });
  const url = policy?.createScriptURL('/worker.js') ?? '/worker.js';
  const worker = new Worker(url as string, { type: 'module' });
  return {
    linkWorker: () => worker,
    stretch: (bytes, costs) =>
      new Promise((resolve) => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = ({ data }) => resolve(data);
        worker.postMessage({ stretch: { bytes, ...costs }, port: port2 }, [port2]);
      }),
  };
}

const hestia: Hestia = createHestia({
  server,
  app: { name: 'Lamps', domain: 'example.lamps' },
  scopes: ['records', 'link', 'proxy'],
  collections: [],
  ...(location.pathname === '/strict' && inWorker()),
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
    trustedTypes?: {
      createPolicy(
        name: string,
        rules: { createScriptURL(url: string): string },
      ): { createScriptURL(url: string): unknown };
    };
  }
}
window.app = app;
