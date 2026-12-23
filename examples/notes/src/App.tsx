// SPDX-License-Identifier: Apache-2.0
import { HestiaError } from 'hestia-client';
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { Found, Saved } from './note.ts';
import { inWords, type Message, type Started } from './start.ts';

/** What the person has to decide about before anything is written. */
type Question = Exclude<Found, { kind: 'none' }>;

export function App(app: Started) {
  const [connected, setConnected] = useState(app.connected);
  const [text, setText] = useState(app.draft);
  /** The text the server is known to hold, '' for none, and the revision the next write builds on. */
  const [synced, setSynced] = useState({ text: '', rev: 0 });
  const [question, setQuestion] = useState<Question | null>(null);
  const [message, setMessage] = useState<Message | null>(app.message);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const unsaved = text !== synced.text;

  /** The text on the page may be the only copy from now on: it counts as unsaved. */
  const doubt = () => setSynced(({ rev }) => ({ text: '', rev }));
  const say = (words: string) => setMessage({ tone: 'status', text: words });
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    try {
      await work();
    } catch (error) {
      if (error instanceof HestiaError && error.code === 'signed_out') {
        setConnected(false);
        // Nobody can ask the server any more, so the text stays on the page.
        doubt();
      }
      setMessage({ tone: 'alert', text: inWords(error) });
    }
    setBusy(false);
  };

  const take = (found: { text: string; rev: number }) => {
    setText(found.text);
    setSynced(found);
    setQuestion(null);
    app.forgetDraft();
  };
  const show = (found: Found | Saved) => {
    if (found.kind === 'saved') {
      take({ text, rev: found.rev });
      say(`Saved, encrypted, as revision ${found.rev}.`);
    } else if (found.kind === 'none') {
      setSynced({ text: '', rev: 0 });
      setQuestion(null);
      say('This browser has no note on the server yet.');
    } else if (found.kind === 'note' && (!unsaved || found.text === text)) {
      take(found);
      say(`Loaded revision ${found.rev}.`);
    } else {
      doubt();
      setQuestion(found);
    }
  };
  const load = () => run(async () => show(await app.store.load()));
  const save = (base: number) => run(async () => show(await app.store.save(text, base)));

  // Without this, someone could type into an empty field without knowing that there is a note already.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the page opens
  useEffect(() => {
    if (app.connected) load();
  }, []);

  /** On the way to the server, with the text handed over. */
  const leaving = useRef(false);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (unsaved && !leaving.current) event.preventDefault();
    };
    // Back from there, the browser may show the page as it was.
    const back = () => {
      leaving.current = false;
    };
    addEventListener('beforeunload', warn);
    addEventListener('pageshow', back);
    return () => {
      removeEventListener('beforeunload', warn);
      removeEventListener('pageshow', back);
    };
  }, [unsaved]);
  const connect = (address: string) =>
    run(async () => {
      leaving.current = true;
      try {
        // Also a text that seemed saved: the server may have lost it since.
        await app.connect(address, text);
      } catch (error) {
        leaving.current = false;
        throw error;
      }
    });

  // A decision takes its buttons with it, and the focus would be nowhere. Before anything is painted, here and in
  // Decision: a moment later it would take the focus from where someone has already tapped.
  const asked = useRef(false);
  useLayoutEffect(() => {
    if (asked.current && !question) field.current?.focus();
    asked.current = question !== null;
  }, [question]);

  return (
    <main aria-busy={busy}>
      <header>
        <p className="label">Example app</p>
        <h1>Notes</h1>
        <p>One note, encrypted in this browser before it goes to your server.</p>
      </header>

      {connected ? (
        <section className="connection">
          <p>
            Connected to <strong>{app.server}</strong>
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await app.disconnect();
                setConnected(false);
                say('Disconnected. The note stays on the server, its key in this browser.');
              })
            }
          >
            Disconnect
          </button>
        </section>
      ) : (
        <Connect suggestion={app.suggestion} busy={busy} onConnect={connect} />
      )}

      {/* Also without a connection, as long as there is something to lose. */}
      {(connected || unsaved) && (
        <section>
          <TextField label="Your note" value={text} onChange={setText} busy={busy} field={field} />
          {connected && question && (
            <Decision
              // A new one for each answer of the server, so that it takes the focus again.
              key={`${question.kind} ${question.rev}`}
              question={question}
              busy={busy}
              empty={text === ''}
              onSave={() => save(question.rev)}
              onTake={(found) => {
                take(found);
                say(`Kept revision ${found.rev} from the server.`);
              }}
            />
          )}
          {connected && (
            <div className="buttons">
              {!question && (
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => save(synced.rev)}
                >
                  Save
                </button>
              )}
              <button type="button" disabled={busy} onClick={load}>
                Load
              </button>
            </div>
          )}
        </section>
      )}

      {message?.tone === 'alert' && (
        <p role="alert" className="notice">
          {message.text}
        </p>
      )}
      {/* Always there: screen readers announce only what changes in a region they know. */}
      <p role="status">{busy ? 'One moment…' : message?.tone === 'status' && message.text}</p>

      <footer>
        <p>
          This example keeps its key only in this browser. Clear the browser's data and your note is
          lost. Another browser has another key, and so a note of its own.
        </p>
        <p>Its encryption has not been reviewed yet: write only made-up text.</p>
      </footer>
    </main>
  );
}

function Connect({
  suggestion,
  busy,
  onConnect,
}: {
  suggestion: string;
  busy: boolean;
  onConnect: (address: string) => void;
}) {
  const id = useId();
  const [address, setAddress] = useState(suggestion);
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) onConnect(address.trim());
      }}
    >
      <label htmlFor={id} className="label">
        Your server
      </label>
      <input
        id={id}
        type="url"
        value={address}
        onChange={(event) => setAddress(event.target.value)}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
      />
      <button type="submit" className="primary" disabled={busy}>
        Connect
      </button>
    </form>
  );
}

function TextField({
  label,
  value,
  onChange,
  busy = false,
  field,
}: {
  label: string;
  value: string;
  /** Without it the text can only be read. */
  onChange?: (text: string) => void;
  busy?: boolean;
  field?: React.Ref<HTMLTextAreaElement>;
}) {
  const id = useId();
  return (
    <>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <textarea
        id={id}
        ref={field}
        rows={onChange ? 8 : 5}
        value={value}
        onChange={(event) => onChange?.(event.target.value)}
        // Not disabled, which would take the focus away. What arrives must not overwrite what is typed meanwhile.
        readOnly={busy || !onChange}
      />
    </>
  );
}

/** Asks before anything is overwritten. */
function Decision({
  question,
  busy,
  empty,
  onSave,
  onTake,
}: {
  question: Question;
  busy: boolean;
  /** Nothing is typed, so there is nothing worth replacing the server's record with. */
  empty: boolean;
  onSave: () => void;
  onTake: (found: { text: string; rev: number }) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => heading.current?.focus(), []);

  const parts = ((): {
    title: string;
    words: string;
    action: string;
    /** Replacing destroys something nobody here has seen. */
    danger?: true;
    theirs?: ReactNode;
  } => {
    switch (question.kind) {
      case 'note':
        return {
          title: 'Two versions of your note',
          words:
            'The note on the server differs from yours. Which one do you want to keep? The other one is lost.',
          action: 'Keep mine',
          theirs: <TextField label="On the server" value={question.text} />,
        };
      case 'older': {
        const words = `The server sent revision ${question.rev}, but this browser has already seen revision ${question.seen}. It may have been restored from a backup, you may be connected to a different server, or it holds the newer note back.`;
        if (question.text === null) {
          return {
            title: 'An older note this browser cannot read',
            words: `${words} What it sent cannot be opened either. It is still there. If you replace it, it is lost for good.`,
            action: 'Replace it with my note',
            danger: true,
          };
        }
        return {
          title: 'An older note on the server',
          words: `${words} The older note was not applied.`,
          action: 'Save my note on top of it',
          theirs: <TextField label="On the server, older" value={question.text} />,
        };
      }
      case 'gone':
        return {
          title: 'Nothing on the server',
          words:
            'The server no longer has your note, though it was there before. It may have been set up anew or restored from a backup, you may be connected to a different server, or it holds the note back.',
          action: 'Save my note again',
        };
      case 'unreadable':
        return {
          title: 'A note this browser cannot read',
          words:
            "The note on the server cannot be opened: someone changed it, or it was not written with this browser's key. It is still there. If you replace it, it is lost for good.",
          action: 'Replace it with my note',
          danger: true,
        };
    }
  })();

  return (
    <div className="decision">
      <h2 ref={heading} tabIndex={-1}>
        {parts.title}
      </h2>
      <p role="alert">{parts.words}</p>
      {parts.theirs}
      <div className="buttons">
        <button
          type="button"
          className={parts.danger && 'danger'}
          disabled={busy || (empty && question.kind !== 'note')}
          onClick={onSave}
        >
          {parts.action}
        </button>
        {question.kind === 'note' && (
          <button type="button" disabled={busy} onClick={() => onTake(question)}>
            Keep theirs
          </button>
        )}
      </div>
    </div>
  );
}
