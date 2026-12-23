// SPDX-License-Identifier: Apache-2.0
import { useState } from 'react';
import { CarefulButton, Panel, TextArea, useTask } from '../components.tsx';
import {
  deleteAll,
  deleteNote,
  type Note,
  notesOf,
  type Saved,
  saveNote,
  type Theirs,
  writeMany,
} from '../sdk/notes.ts';
import source from '../sdk/notes.ts?raw';
import type { Hestia } from '../sdk/planned.ts';
import type { Sync, SyncState } from '../sdk/sync.ts';

const mostShown = 20;

export function Notes({ hestia, sync, state }: { hestia: Hestia; sync: Sync; state: SyncState }) {
  const task = useTask();
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<Note | null>(null);
  const [conflict, setConflict] = useState<Theirs | null>(null);
  const notes = notesOf(state);

  const close = () => {
    setEditing(null);
    setConflict(null);
  };
  /** The write itself brings a signal, too; not waiting for it, the list is right at once. */
  const settle = async (saved: Saved, words: string, whenConflict: (theirs: Theirs) => string) => {
    await sync.pull();
    return saved.kind === 'saved' ? words : whenConflict(saved.current);
  };
  const add = () =>
    task.run(async () => {
      const saved = await saveNote(hestia, { key: crypto.randomUUID(), text: draft, rev: 0 });
      setDraft('');
      return settle(saved, 'Saved, encrypted.', () => 'There is one already.');
    });
  const save = (note: Note) =>
    task.run(async () => {
      const saved = await saveNote(hestia, note);
      if (saved.kind === 'conflict') setConflict(saved.current);
      else close();
      return settle(saved, `Saved, encrypted, as revision ${note.rev + 1}.`, () => '');
    });
  const remove = (note: Note) =>
    task.run(async () =>
      settle(
        await deleteNote(hestia, note),
        'Deleted, on all devices.',
        () => 'It had changed on another device, so it was not deleted. Look at it again.',
      ),
    );

  return (
    <Panel
      title="Notes"
      intro="Small records. Change the same note on two devices at once: nothing is overwritten unasked."
      file="src/sdk/notes.ts"
      source={source}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!task.busy && draft) add();
        }}
      >
        <TextArea
          label="New note"
          value={draft}
          readOnly={task.busy}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" className="primary" disabled={task.busy || !draft}>
          Save
        </button>
      </form>

      {notes.length > 0 && (
        <ul className="list">
          {(notes.length > mostShown ? notes.slice(-mostShown) : notes).map((note) => (
            <li key={note.key}>
              {editing?.key === note.key ? (
                <Editor
                  note={editing}
                  conflict={conflict}
                  busy={task.busy}
                  onChange={(text) => setEditing({ ...editing, text })}
                  onSave={() => save(editing)}
                  onKeepMine={(rev) => {
                    setConflict(null);
                    save({ ...editing, rev });
                  }}
                  onClose={close}
                />
              ) : (
                <>
                  <p className="text">{note.text}</p>
                  <p className="label">Revision {note.rev}</p>
                  <div className="buttons">
                    <button
                      type="button"
                      disabled={task.busy}
                      onClick={() => {
                        setConflict(null);
                        setEditing(note);
                      }}
                    >
                      Edit
                    </button>
                    <button type="button" disabled={task.busy} onClick={() => remove(note)}>
                      Delete
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {/* Deleted elsewhere while it was being changed here: what was typed must not vanish with it. */}
      {editing && !notes.some(({ key }) => key === editing.key) && (
        <Editor
          note={editing}
          conflict={conflict}
          busy={task.busy}
          onChange={(text) => setEditing({ ...editing, text })}
          onSave={() => save(editing)}
          onKeepMine={(rev) => {
            setConflict(null);
            save({ ...editing, rev });
          }}
          onClose={close}
        />
      )}
      {notes.length > mostShown && (
        <p className="muted">
          The latest {mostShown} of {notes.length} notes.
        </p>
      )}

      <button
        type="button"
        disabled={task.busy}
        onClick={() =>
          task.run(async () => {
            const startedAt = performance.now();
            await writeMany(hestia, 100);
            const ms = Math.round(performance.now() - startedAt);
            await sync.pull();
            return `100 notes encrypted and written in ${ms} ms.`;
          })
        }
      >
        Write 100 notes at once
      </button>
      {notes.length > 1 && (
        <CarefulButton
          label="Delete all notes"
          warning={`${notes.length} notes go, on all devices.`}
          disabled={task.busy}
          onConfirm={() =>
            task.run(async () => {
              const left = await deleteAll(hestia, notes);
              await sync.pull();
              return left === 0
                ? 'All notes are deleted.'
                : `${left} had changed on another device and stayed.`;
            })
          }
        />
      )}
      {task.outcome}
    </Panel>
  );
}

function Editor({
  note,
  conflict,
  busy,
  onChange,
  onSave,
  onKeepMine,
  onClose,
}: {
  note: Note;
  conflict: Theirs | null;
  busy: boolean;
  onChange: (text: string) => void;
  onSave: () => void;
  /** Writes on top of the revision given. */
  onKeepMine: (rev: number) => void;
  onClose: () => void;
}) {
  return (
    <div className="stack">
      <TextArea
        label={`Your change to revision ${note.rev}`}
        value={note.text}
        readOnly={busy}
        autoFocus
        onChange={(event) => onChange(event.target.value)}
      />
      {conflict ? (
        <div className="decision">
          <h3>Changed on another device</h3>
          {conflict.text === null ? (
            <p role="alert">
              It was deleted there, or can no longer be opened. Yours is not saved.
            </p>
          ) : (
            <>
              <p role="alert">Which one do you want to keep? The other one is lost.</p>
              <TextArea
                label={`On the server, revision ${conflict.rev}`}
                value={conflict.text}
                readOnly
              />
            </>
          )}
          <div className="buttons">
            <button type="button" disabled={busy} onClick={() => onKeepMine(conflict.rev)}>
              Keep mine
            </button>
            <button type="button" disabled={busy} onClick={onClose}>
              Keep theirs
            </button>
          </div>
        </div>
      ) : (
        <div className="buttons">
          <button type="button" className="primary" disabled={busy} onClick={onSave}>
            Save the change
          </button>
          <button type="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
