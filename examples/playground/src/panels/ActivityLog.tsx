// SPDX-License-Identifier: Apache-2.0
import { useSyncExternalStore } from 'react';
import type { Activity, Content, Entry } from '../activity.ts';
import source from '../activity.ts?raw';
import { bytes, Panel } from '../components.tsx';

export function ActivityLog({ activity }: { activity: Activity }) {
  const entries = useSyncExternalStore(activity.subscribe, activity.entries);
  return (
    <Panel
      title="Activity"
      intro="Every request this page has sent to Hestia, newest first. Open one to see what the server gets to see: ciphertext, unless Hestia makes a call to the internet for the app. What goes to your computer at home takes a line of its own and is not listed. Nothing about signing in is recorded but that it happened."
      sources={{ 'src/activity.ts': source }}
    >
      {entries.length === 0 ? (
        <p className="muted">Nothing yet.</p>
      ) : (
        <>
          <ul className="log">
            {entries.map((entry) => (
              <li key={entry.id}>
                <Line entry={entry} />
              </li>
            ))}
          </ul>
          <button type="button" onClick={activity.clear}>
            Clear the list
          </button>
        </>
      )}
    </Panel>
  );
}

function Line({ entry }: { entry: Entry }) {
  const { sent, received } = entry;
  const head = (
    <>
      <span className="request">
        {entry.method} {entry.path}
      </span>
      <span className="facts">
        <span className={entry.failed || (entry.status ?? 0) >= 400 ? 'bad' : undefined}>
          {entry.failed ? 'no answer' : (entry.status ?? '…')}
        </span>
        {entry.ms !== undefined && <span>{Math.round(entry.ms)} ms</span>}
        {sent && <span>↑ {bytes(sent.bytes)}</span>}
        {received && <span>↓ {bytes(received.bytes)}</span>}
      </span>
    </>
  );
  if (!sent?.text && !received?.text) return <div className="line">{head}</div>;
  return (
    <details>
      <summary className="line">{head}</summary>
      <Body label="Sent" content={sent} />
      <Body label="Received" content={received} />
    </details>
  );
}

function Body({ label, content }: { label: string; content: Content | undefined }) {
  if (!content?.text) return null;
  return (
    <>
      <p className="label">{label}</p>
      <pre className="wrap">{content.text}</pre>
    </>
  );
}
