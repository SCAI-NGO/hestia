// SPDX-License-Identifier: Apache-2.0

import type { Hestia, TokenStore, VaultState } from 'hestia-client';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Activity } from './activity.ts';
import { Refresh } from './components.tsx';
import { linkToDevice, mostDevices } from './device.ts';
import { ActivityLog } from './panels/ActivityLog.tsx';
import { Connection } from './panels/Connection.tsx';
import { Files } from './panels/Files.tsx';
import { Notes } from './panels/Notes.tsx';
import { SyncStatus } from './panels/SyncStatus.tsx';
import { Vault } from './panels/Vault.tsx';
import type { Connection as Connected, Create } from './sdk/connect.ts';
import { Sync } from './sdk/sync.ts';

export interface AppProps {
  device: number;
  connection: Connected;
  create: Create;
  activity: Activity;
  storage: TokenStore;
}

export function App({ device, connection, create, activity, storage }: AppProps) {
  const { hestia } = connection;
  const [signedIn, setSignedIn] = useState(connection.signedIn);
  const [vault, setVault] = useState<VaultState>(connection.vault);
  const refresh = async () => {
    setSignedIn(await hestia.signedIn());
    setVault(await hestia.vault.state());
  };
  return (
    <Refresh value={refresh}>
      <main>
        <header>
          <p className="label">Device {device}</p>
          <h1>Hestia Playground</h1>
          <p>
            Try what Hestia can do, and read how an app does it. Write only made-up things: nobody
            has audited Hestia yet.
          </p>
          {device < mostDevices && (
            <p>
              <a href={linkToDevice(device + 1)} target="_blank" rel="noopener">
                Open device {device + 1} in a new tab
              </a>
            </p>
          )}
        </header>
        <Connection connection={connection} signedIn={signedIn} create={create} />
        {signedIn && <Vault hestia={hestia} state={vault} device={device} />}
        {signedIn && vault === 'unlocked' && (
          <Data hestia={hestia} storage={storage} refresh={refresh} />
        )}
        <ActivityLog activity={activity} />
      </main>
    </Refresh>
  );
}

/** Gone with the open vault, and what it has read with it. */
function Data({
  hestia,
  storage,
  refresh,
}: {
  hestia: Hestia;
  storage: TokenStore;
  refresh: () => Promise<void>;
}) {
  const [sync] = useState(() => new Sync(hestia));
  const state = useSyncExternalStore(sync.subscribe, sync.state);
  useEffect(() => sync.start(), [sync]);
  // It works in the background, so nobody else notices when the access has ended.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when there is a new error
  useEffect(() => {
    if (state.error !== undefined) void refresh();
  }, [state.error]);
  return (
    <>
      <Notes hestia={hestia} sync={sync} state={state} storage={storage} />
      <Files hestia={hestia} sync={sync} state={state} />
      <SyncStatus sync={sync} state={state} />
    </>
  );
}
