// SPDX-License-Identifier: Apache-2.0

import type { Hestia } from 'hestia-client';
import { useRef, useState } from 'react';
import { bytes, Panel, useTask } from '../components.tsx';
import {
  deleteFile,
  deleteLeftovers,
  download,
  filesOf,
  findLeftovers,
  type StoredFile,
  upload,
} from '../sdk/files.ts';
import source from '../sdk/files.ts?raw';
import type { Sync, SyncState } from '../sdk/sync.ts';

/** How much of a file "Look inside" fetches. */
const partBytes = 64;

export function Files({ hestia, sync, state }: { hestia: Hestia; sync: Sync; state: SyncState }) {
  const task = useTask();
  const [chosen, setChosen] = useState<{ key: string; file: File } | null>(null);
  const [sent, setSent] = useState<number | null>(null);
  const [part, setPart] = useState<{ key: string; text: string } | null>(null);
  const stopping = useRef<AbortController>(undefined);
  const picker = useRef<HTMLInputElement>(null);
  const files = filesOf(state);

  const send = ({ key, file }: { key: string; file: File }) =>
    task.run(async () => {
      stopping.current = new AbortController();
      try {
        await upload(hestia, key, file, { onProgress: setSent, signal: stopping.current.signal });
      } finally {
        stopping.current = undefined;
      }
      setChosen(null);
      setSent(null);
      if (picker.current) picker.current.value = '';
      await sync.pull();
      return `${file.name} is stored, encrypted.`;
    });

  return (
    <Panel
      title="Files"
      intro="Sent in encrypted parts. An upload that breaks off goes on where it stopped."
      sources={{ 'src/sdk/files.ts': source }}
    >
      <label className="field">
        <span className="label">A made-up file</span>
        <input
          ref={picker}
          type="file"
          disabled={task.busy}
          onChange={(event) => {
            const file = event.target.files?.[0];
            // The key stays with the file chosen, so that sending it again goes on with the same upload.
            setChosen(file ? { key: crypto.randomUUID(), file } : null);
            setSent(null);
          }}
        />
      </label>
      {chosen && sent !== null && (
        <div className="field">
          <progress max={chosen.file.size} value={sent} aria-label="Sent" />
          <p className="hint">
            {bytes(sent)} of {bytes(chosen.file.size)}
          </p>
        </div>
      )}
      <div className="buttons">
        <button
          type="button"
          className="primary"
          disabled={task.busy || !chosen}
          onClick={() => chosen && send(chosen)}
        >
          {sent === null ? 'Send' : 'Go on'}
        </button>
        {task.busy && stopping.current && (
          <button type="button" onClick={() => stopping.current?.abort()}>
            Break off
          </button>
        )}
      </div>

      {files.length > 0 && (
        <ul className="list">
          {files.map((file) => (
            <li key={file.key}>
              <p className="text">{file.name}</p>
              <p className="label">{bytes(file.size)}</p>
              <div className="buttons">
                <button
                  type="button"
                  disabled={task.busy}
                  onClick={() =>
                    task.run(async () => {
                      const content = await download(hestia, file);
                      hand(content, file);
                      return `${file.name} was fetched and decrypted.`;
                    })
                  }
                >
                  Download
                </button>
                <button
                  type="button"
                  disabled={task.busy || file.size === 0}
                  onClick={() =>
                    task.run(async () => {
                      const end = Math.min(partBytes, file.size);
                      const content = await download(hestia, file, { start: 0, end });
                      setPart({ key: file.key, text: hex(await content.arrayBuffer()) });
                      return `Only the part with the first ${end} bytes was fetched.`;
                    })
                  }
                >
                  Look inside
                </button>
                <button
                  type="button"
                  disabled={task.busy}
                  onClick={() =>
                    task.run(async () => {
                      await deleteFile(hestia, file);
                      await sync.pull();
                      return `${file.name} is deleted, on all devices.`;
                    })
                  }
                >
                  Delete
                </button>
              </div>
              {part?.key === file.key && <pre className="wrap">{part.text}</pre>}
            </li>
          ))}
        </ul>
      )}

      <button
        type="button"
        disabled={task.busy}
        onClick={() =>
          task.run(async () => {
            // First up to date, or a file another device has just stored would look like a leftover.
            await sync.pull();
            const left = await findLeftovers(hestia, filesOf(sync.state()));
            await deleteLeftovers(hestia, left);
            return left.length === 0
              ? 'Nothing is left over from uploads that were never finished.'
              : `${left.length} left over from unfinished uploads, now deleted.`;
          })
        }
      >
        Clean up leftovers
      </button>
      <button
        type="button"
        disabled={task.busy}
        onClick={() =>
          task.run(async () => {
            // With a limit, warn before it is reached: a write that finds no room fails with `full`.
            const { bytes: used, left } = await hestia.usage();
            const room =
              left === null ? 'You have no limit here.' : `There is room for ${bytes(left)} more.`;
            return `This app has stored ${bytes(used)}. ${room}`;
          })
        }
      >
        How much is stored?
      </button>
      {task.outcome}
    </Panel>
  );
}

/** Lets the browser save it under its name. */
function hand(content: Blob, { name }: StoredFile): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(content);
  link.download = name;
  link.click();
  // Not at once: the browser reads it after this.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

const hex = (content: ArrayBuffer) =>
  [...new Uint8Array(content)].map((byte) => byte.toString(16).padStart(2, '0')).join(' ');
