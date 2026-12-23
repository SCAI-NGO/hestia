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
      sources={{ 'src/sdk/sync.ts': source }}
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
          <dt className="label">Last news</dt>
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
      <div className="buttons">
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
        <button
          type="button"
          disabled={task.busy}
          onClick={() =>
            task.run(async () => {
              const { same, different } = await sync.compare();
              return `${same} the same as on the server, ${different} different. Compared without fetching any content.`;
            })
          }
        >
          Compare with the server
        </button>
      </div>
      {task.outcome}
    </Panel>
  );
}
