// SPDX-License-Identifier: Apache-2.0
import {
  type ComponentProps,
  createContext,
  Fragment,
  type ReactNode,
  type Ref,
  useContext,
  useId,
  useState,
} from 'react';
import { inWords } from './sdk/errors.ts';

/**
 * Asks the SDK again whether there is an access and an open vault. Give it an error, and it says whether that ended one
 * of them; the page shows it then, since the panel may be gone.
 */
export const Refresh = createContext<(error?: unknown) => Promise<boolean>>(async () => false);

/** One area of the page, with the source files behind it. */
export function Panel({
  title,
  intro,
  sources,
  children,
}: {
  title: string;
  intro: ReactNode;
  /** What the files hold, by their path in this example. */
  sources: Record<string, string>;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="panel" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      <p className="intro">{intro}</p>
      {children}
      <details>
        <summary>How this works</summary>
        {Object.entries(sources).map(([file, source]) => (
          <Fragment key={file}>
            <p className="label">{file}</p>
            <pre>
              <code>{source.replace(/^\/\/ SPDX.*\n/, '')}</code>
            </pre>
          </Fragment>
        ))}
      </details>
    </section>
  );
}

export function Field({
  label,
  hint,
  ...input
}: { label: string; hint?: string } & Omit<ComponentProps<'input'>, 'id' | 'className'>) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id} className="label">
        {label}
      </label>
      <input
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        aria-describedby={hint && `${id}-hint`}
        {...input}
        id={id}
      />
      {hint && (
        <p id={`${id}-hint`} className="hint">
          {hint}
        </p>
      )}
    </div>
  );
}

export function TextArea({
  label,
  ...input
}: { label: string; ref?: Ref<HTMLTextAreaElement> } & Omit<
  ComponentProps<'textarea'>,
  'id' | 'className'
>) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id} className="label">
        {label}
      </label>
      <textarea rows={3} {...input} id={id} />
    </div>
  );
}

/** A button that asks once more, for what cannot be undone. */
export function CarefulButton({
  label,
  warning,
  disabled,
  onConfirm,
}: {
  label: string;
  warning: string;
  disabled: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" className="danger" disabled={disabled} onClick={() => setAsking(true)}>
        {label}
      </button>
    );
  }
  return (
    <div className="decision">
      <p role="alert">{warning}</p>
      <div className="buttons">
        <button
          type="button"
          className="danger"
          disabled={disabled}
          onClick={() => {
            setAsking(false);
            onConfirm();
          }}
        >
          Yes, {label.charAt(0).toLowerCase() + label.slice(1)}
        </button>
        {/* The safe answer has the focus. */}
        <button
          type="button"
          // biome-ignore lint/a11y/noAutofocus: the button that was pressed is gone, and the focus with it
          autoFocus
          onClick={() => setAsking(false)}
        >
          No, leave it
        </button>
      </div>
    </div>
  );
}

export interface Task {
  readonly busy: boolean;
  /** Runs what a button does, and shows what it returns, or its error. Never throws. */
  run(work: () => Promise<string | undefined>): Promise<void>;
  /** What has come of it, to be placed in the panel. */
  readonly outcome: ReactNode;
}

export function useTask(problem?: string): Task {
  const refresh = useContext(Refresh);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(problem ? { alert: true, text: problem } : null);
  return {
    busy,
    async run(work) {
      setBusy(true);
      setMessage(null);
      try {
        const text = await work();
        if (text) setMessage({ alert: false, text });
      } catch (error) {
        if (!(await refresh(error))) setMessage({ alert: true, text: inWords(error) });
      }
      setBusy(false);
    },
    outcome: (
      <>
        {message?.alert && (
          <p role="alert" className="notice">
            {message.text}
          </p>
        )}
        {/* Always there: screen readers announce only what changes in a region they know. */}
        <p role="status">{busy ? 'One moment…' : !message?.alert && message?.text}</p>
      </>
    ),
  };
}

export function bytes(count: number): string {
  if (count < 1024) return `${count} B`;
  const units = ['KiB', 'MiB', 'GiB'];
  let size = count / 1024;
  let unit = 0;
  // Rounded first, or 1023.99 KiB would read as 1,024.
  while (Number(size.toFixed(1)) >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit++;
  }
  return `${size.toFixed(1)} ${units[unit]}`;
}
