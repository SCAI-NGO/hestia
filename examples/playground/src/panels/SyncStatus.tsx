// SPDX-License-Identifier: Apache-2.0
import { Panel, useTask } from '../components.tsx';
import type { Sync, SyncState } from '../sdk/sync.ts';
import source from '../sdk/sync.ts?raw';

export function SyncStatus({ sync, state }: { sync: Sync; state: SyncState }) {
  const task = useTask();
  return (
    <Panel
      title="Sync"
      intro="The server tells every open device when something has changed, and the device fetches only what is new. Open a second device beside this one to watch it."
      file="src/sdk/sync.ts"
      source={source}
    >
      <dl className="facts-grid">
        <div>
          <dt className="label">Read up to</dt>
          <dd>{state.cursor}</dd>
        </div>
        <div>
          <dt className="label">Last look</dt>
          <dd>{state.at ? state.at.toLocaleTimeString() : 'not yet'}</dd>
        </div>
        <div>
          <dt className="label">It brought</dt>
          <dd>
            {state.received} {state.received === 1 ? 'record' : 'records'}
          </dd>
        </div>
      </dl>
      {state.unreadable > 0 && (
        <p className="notice">
          {state.unreadable} {state.unreadable === 1 ? 'record does' : 'records do'} not open:
          changed by someone, or written with another key.
        </p>
      )}
      {state.error !== undefined && !task.busy && (
        <p className="notice">The last look failed. The next change tries again.</p>
      )}
      <button
        type="button"
        disabled={task.busy}
        onClick={() =>
          task.run(async () => {
            await sync.pull();
            return 'This device is up to date.';
          })
        }
      >
        Look now
      </button>
      {task.outcome}
    </Panel>
  );
}
