// SPDX-License-Identifier: Apache-2.0
import { HestiaError } from 'hestia-client';
import { type ComponentProps, type ReactNode, useId, useState } from 'react';
import { inWords } from './sdk/errors.ts';

/** One area of the page, with the source file behind it. */
export function Panel({
  title,
  intro,
  file,
  source,
  children,
}: {
  title: string;
  intro: ReactNode;
  /** Where `source` stands, as a path in this example. */
  file: string;
  source: string;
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
        <p className="label">{file}</p>
        <pre>
          <code>{source.replace(/^\/\/ SPDX.*\n/, '')}</code>
        </pre>
      </details>
    </section>
  );
}

export function Field({
  label,
  ...input
}: { label: string } & Omit<ComponentProps<'input'>, 'id' | 'className'>) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id} className="label">
        {label}
      </label>
      <input autoCapitalize="none" autoCorrect="off" spellCheck={false} {...input} id={id} />
    </div>
  );
}

export interface Task {
  readonly busy: boolean;
  /** Runs one thing at a time. An error is shown, never thrown. */
  run(work: () => Promise<string | undefined>): Promise<void>;
  /** What has come of it, to be placed in the panel. */
  readonly outcome: ReactNode;
}

/** What every button does: be busy, then say what came of it. `onSignedOut` is told when the access has ended. */
export function useTask(onSignedOut: () => void, first?: string): Task {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(first ? { alert: true, text: first } : null);
  return {
    busy,
    async run(work) {
      setBusy(true);
      setMessage(null);
      try {
        const text = await work();
        if (text) setMessage({ alert: false, text });
      } catch (error) {
        setMessage({ alert: true, text: inWords(error) });
        if (error instanceof HestiaError && error.code === 'signed_out') onSignedOut();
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
