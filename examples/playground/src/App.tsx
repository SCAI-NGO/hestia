// SPDX-License-Identifier: Apache-2.0
import { useState } from 'react';
import type { Activity } from './activity.ts';
import { linkToDevice, mostDevices } from './device.ts';
import { ActivityLog } from './panels/ActivityLog.tsx';
import { Connection } from './panels/Connection.tsx';
import type { Connection as Connected, Create } from './sdk/connect.ts';

export interface AppProps {
  device: number;
  connection: Connected;
  create: Create;
  activity: Activity;
}

export function App({ device, connection, create, activity }: AppProps) {
  const [signedIn, setSignedIn] = useState(connection.signedIn);
  const signedOut = () => setSignedIn(false);
  return (
    <main>
      <header>
        <p className="label">Device {device}</p>
        <h1>Hestia Playground</h1>
        <p>
          Try what Hestia can do, and read how an app does it. Write only made-up things: nobody has
          audited Hestia yet.
        </p>
        {device < mostDevices && (
          <p>
            <a href={linkToDevice(device + 1)} target="_blank" rel="noopener">
              Open device {device + 1} in a new tab
            </a>
          </p>
        )}
      </header>
      <Connection
        connection={connection}
        signedIn={signedIn}
        create={create}
        onSignedOut={signedOut}
      />
      <ActivityLog activity={activity} />
    </main>
  );
}
