// SPDX-License-Identifier: AGPL-3.0-only
import type { Homes as HomesAnswer } from 'hestia-protocol';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { addHome, asFailure, readHomes, removeHome } from './api.ts';
import { Button, Field, FormError } from './components.tsx';

type Home = HomesAnswer['homes'][number];

/** The person's own computers that their apps can reach through Hestia. */
export function Homes({ onSignedOut }: { onSignedOut: () => Promise<unknown> }) {
  const [homes, setHomes] = useState<readonly Home[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  /** The home the person is being asked about. */
  const [asked, setAsked] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  /** For the program at home. It is shown once. */
  const [code, setCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  /** False once it is known that this server has none. */
  const [offered, setOffered] = useState(true);
  const heading = useRef<HTMLHeadingElement>(null);

  const attempt = useCallback(
    async (work: () => Promise<void>) => {
      setBusy(true);
      setFailure(null);
      try {
        await work();
      } catch (error) {
        const failure = asFailure(error);
        if (failure.code === 'not_signed_in') await onSignedOut();
        if (failure.code === 'not_found') setOffered(false);
        setFailure(failure.message);
      }
      setBusy(false);
    },
    [onSignedOut],
  );
  const load = useCallback(() => attempt(async () => setHomes(await readHomes())), [attempt]);
  useEffect(() => void load(), [load]);

  const add = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name'));
    return attempt(async () => {
      setCode((await addHome(name)).code);
      setCopied(false);
      setAdding(false);
      setHomes(await readHomes());
      heading.current?.focus();
    });
  };
  const remove = (home: Home) =>
    attempt(async () => {
      await removeHome(home.id);
      setHomes((all) => all?.filter((other) => other !== home) ?? null);
      setAsked(null);
      setCode(null);
      heading.current?.focus();
    });

  if (!offered) return null;
  return (
    <section className="flex flex-col gap-3" aria-busy={busy}>
      <h2 ref={heading} tabIndex={-1} className="font-bold text-text outline-none">
        Home links
      </h2>
      <p>
        Let your apps use services on your own computer, such as Ollama. This server passes on what
        it can't read.
      </p>
      {failure && <FormError>{failure}</FormError>}
      {failure && !homes && (
        <Button look="secondary" disabled={busy} onClick={load}>
          Try again
        </Button>
      )}
      {code && (
        <div className="flex flex-col gap-3 rounded-[10px] border-2 border-accent bg-surface px-3 py-3">
          <p>
            Paste this code into the program on your computer within ten minutes. It works once, and
            you won't see it again here.
          </p>
          <code className="font-mono text-sm break-all text-text select-all">{code}</code>
          <div className="grid grid-cols-2 gap-3">
            <Button
              look="secondary"
              onClick={() =>
                attempt(async () => {
                  await navigator.clipboard.writeText(code);
                  setCopied(true);
                })
              }
            >
              {copied ? 'Copied' : 'Copy'}
            </Button>
            <Button look="secondary" disabled={busy} onClick={() => setCode(null)}>
              Done
            </Button>
          </div>
        </div>
      )}
      {homes && homes.length > 0 && (
        <ul className="flex flex-col gap-3">
          {homes.map((home) => (
            <li
              key={home.id}
              className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface px-3 py-3"
            >
              <div className="flex flex-col gap-1">
                <bdi className="break-words text-text">{home.name}</bdi>
                <p className="text-sm">{stateOf(home)}</p>
              </div>
              {asked === home.id ? (
                <>
                  <p>Your apps can no longer reach this computer. Nothing is deleted on it.</p>
                  <div className="grid grid-cols-2 gap-3">
                    <Button look="secondary" disabled={busy} onClick={() => setAsked(null)}>
                      Keep
                    </Button>
                    <Button autoFocus disabled={busy} onClick={() => remove(home)}>
                      Remove
                    </Button>
                  </div>
                </>
              ) : (
                <Button
                  look="secondary"
                  disabled={busy}
                  aria-label={`Remove ${home.name}`}
                  onClick={() => setAsked(home.id)}
                >
                  Remove…
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {homes && !adding && (
        <Button look="secondary" disabled={busy} onClick={() => setAdding(true)}>
          Add a home link
        </Button>
      )}
      {adding && (
        <form onSubmit={add} className="flex flex-col gap-3">
          <Field label="Name of the computer" name="name" autoFocus required maxLength={60} />
          <div className="grid grid-cols-2 gap-3">
            <Button look="secondary" disabled={busy} onClick={() => setAdding(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              Make a code
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

function stateOf({ enrolled, online }: Home): string {
  if (!enrolled) return 'Waiting for its code';
  return online ? 'Online' : 'Offline';
}
