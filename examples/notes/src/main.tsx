// SPDX-License-Identifier: Apache-2.0
import { createHestia } from 'hestia-client';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { browserKeeper } from './keeper.ts';
import { collections } from './note.ts';
import { inWords, start } from './start.ts';

const root = createRoot(document.getElementById('root') as HTMLElement);

const connectTo = (server: string) =>
  createHestia({
    server,
    app: { name: 'Notes', domain: 'example.notes' },
    scopes: ['records'],
    collections,
  });

// Here and not in a component: Hestia's answer in the address can be used only once.
start(browserKeeper, connectTo).then(
  (started) => root.render(<App {...started} />),
  // Such as a browser that refuses to keep anything.
  (error) => root.render(<p role="alert">{inWords(error)}</p>),
);
