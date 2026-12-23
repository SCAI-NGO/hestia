// SPDX-License-Identifier: Apache-2.0
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { Activity } from './activity.ts';
import { deviceOfThisTab } from './device.ts';
import { creator, openConnection } from './sdk/connect.ts';
import { inWords } from './sdk/errors.ts';
import { storageOf } from './storage.ts';

const root = createRoot(document.getElementById('root') as HTMLElement);
const device = deviceOfThisTab();
const storage = storageOf(device);
const activity = new Activity();
const create = creator(storage, activity.fetch);

document.title = `Device ${device} · Hestia Playground`;
// Here and not in a component: Hestia's answer in the address can be used only once.
openConnection(create, storage).then(
  (connection) => root.render(<App {...{ device, connection, create, activity, storage }} />),
  // Such as a browser that refuses to keep anything.
  (error) => root.render(<p role="alert">{inWords(error)}</p>),
);
