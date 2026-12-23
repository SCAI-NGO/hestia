// SPDX-License-Identifier: Apache-2.0

import {
  type Hestia,
  HestiaError,
  type HestiaErrorCode,
  type TokenStore,
  type VaultState,
} from 'hestia-client';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Activity } from './activity.ts';
import { Refresh } from './components.tsx';
import { linkToDevice, mostDevices } from './device.ts';
import { ActivityLog } from './panels/ActivityLog.tsx';
import { Connection } from './panels/Connection.tsx';
import { Elsewhere } from './panels/Elsewhere.tsx';
import { Files } from './panels/Files.tsx';
import { Notes } from './panels/Notes.tsx';
import { SyncStatus } from './panels/SyncStatus.tsx';
import { Vault } from './panels/Vault.tsx';
import type { Connection as Connected, Create } from './sdk/connect.ts';
import { inWords } from './sdk/errors.ts';
import { Sync } from './sdk/sync.ts';

export interface AppProps {
  device: number;
  connection: Connected;
  create: Create;
  activity: Activity;
  storage: TokenStore;
}

/** After these nothing more can be read or written until the person does something. */
const ends = new Set<HestiaErrorCode>(['signed_out', 'locked', 'key_changed', 'other_vault']);

export function App({ device, connection, create, activity, storage }: AppProps) {
  const { hestia } = connection;
  const [signedIn, setSignedIn] = useState(connection.signedIn);
  const [vault, setVault] = useState<VaultState>(connection.vault);
  /** Why the notes and files have gone from the page without anyone having asked for it. */
  const [ended, setEnded] = useState<HestiaError | null>(null);
  const refresh = async (error?: unknown) => {
    const isEnd = error instanceof HestiaError && ends.has(error.code);
    // Another error, such as a mistyped passphrase, does not undo it.
    setEnded((before) => (isEnd ? error : error === undefined ? null : before));
    // The key still opens what lies on this device, so the SDK leaves the vault open. This app keeps next to nothing
    // here, and can only ask for another key.
    if (isEnd && (error.code === 'key_changed' || error.code === 'other_vault'))
      hestia.vault.lock();
    setSignedIn(await hestia.signedIn());
    setVault(await hestia.vault.state());
    return isEnd;
  };
  return (
    <Refresh value={refresh}>
      <main>
        <header>
          <p className="label">Device {device}</p>
          <h1>Hestia Playground</h1>
          <p>
            Try what Hestia can do, and read how an app does it. Write only made-up things: no
            independent audit of Hestia has taken place.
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
        {ended && (
          <p role="alert" className="notice">
            {inWords(ended)}
          </p>
        )}
        {signedIn && <Vault hestia={hestia} state={vault} device={device} ended={ended?.code} />}
        {signedIn && vault === 'unlocked' && (
          <Data hestia={hestia} storage={storage} onError={refresh} />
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
  onError,
}: {
  hestia: Hestia;
  storage: TokenStore;
  onError: (error: unknown) => Promise<boolean>;
}) {
  const [sync] = useState(() => new Sync(hestia));
  const state = useSyncExternalStore(sync.subscribe, sync.state);
  useEffect(() => sync.start(), [sync]);
  // It works in the background, so nobody else notices when the access has ended.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when there is a new error
  useEffect(() => {
    if (state.error !== undefined) void onError(state.error);
  }, [state.error]);
  return (
    <>
      <Notes hestia={hestia} sync={sync} state={state} storage={storage} />
      <Files hestia={hestia} sync={sync} state={state} />
      <Elsewhere hestia={hestia} />
      <SyncStatus sync={sync} state={state} />
    </>
  );
}
