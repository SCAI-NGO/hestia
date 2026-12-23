// SPDX-License-Identifier: AGPL-3.0-only
import { anyTarget, type TargetRef, type Targets as TargetsAnswer } from 'hestia-protocol';
import { Address, asFailure, Button, FormError, type SecurityNote, SecurityNotes } from 'hestia-ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { approveTarget, endTarget, readTargets } from './api.ts';
import { useSettled } from './useSettled.ts';

type App = TargetsAnswer['apps'][number];

function notesOn({ apps, hasHome }: TargetsAnswer): SecurityNote[] {
  const open = apps.filter(({ any }) => any).map(({ domain }) => domain);
  const isUsed = apps.some(({ any, targets }) => any || targets.some(({ approved }) => approved));
  return [
    ...(open.length > 0
      ? [
          {
            id: 'any',
            degree: 'red' as const,
            what: `Apps of ${open.join(', ')} may call any public address.`,
            why: 'A mistake in the app, or something it was talked into, can send what it knows to anyone. With single addresses it could not.',
            steps: [
              'Press "Ask me for each address" below.',
              'The app asks for what it needs. Allow those addresses here.',
            ],
          },
        ]
      : []),
    ...(hasHome && isUsed
      ? [
          {
            id: 'home',
            degree: 'amber' as const,
            what: 'With your home link, your own computer could make these calls.',
            why: 'This server sees what passes here, including keys for the addresses, though it keeps none of it. Through your home link it sees nothing.',
            steps: [
              'In the app, choose your computer for these calls.',
              'Then remove the addresses here.',
            ],
          },
        ]
      : []),
  ];
}

/** Which addresses the person's apps may call through this server. */
export function Targets({ onSignedOut }: { onSignedOut: () => Promise<unknown> }) {
  const [answer, setAnswer] = useState<TargetsAnswer | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  /** The domain for which the person is about to allow everything. */
  const [asked, setAsked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const settled = useSettled(answer);

  const attempt = useCallback(
    async (work: () => Promise<unknown>) => {
      setBusy(true);
      setFailure(null);
      try {
        await work();
        setAnswer(await readTargets());
        return true;
      } catch (error) {
        const failure = asFailure(error);
        if (failure.code === 'not_signed_in') await onSignedOut();
        // A server without the proxy.
        if (failure.code !== 'not_found') setFailure(failure.message);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [onSignedOut],
  );
  useEffect(() => void attempt(async () => {}), [attempt]);

  const change = async (send: (target: TargetRef) => Promise<void>, target: TargetRef) => {
    // The button that had the focus is gone.
    if (await attempt(() => send(target))) heading.current?.focus();
    setAsked(null);
  };

  if (!answer?.apps.length && !failure) return null;
  const notes = answer ? notesOn(answer) : [];
  return (
    <section className="flex flex-col gap-3" aria-busy={busy}>
      <h2 ref={heading} tabIndex={-1} className="font-bold text-text outline-none">
        Addresses your apps call
      </h2>
      <p>
        Many services refuse calls from an app in the browser. This server makes them instead, to
        the addresses you allow. It sees what passes, but keeps nothing.
      </p>
      {failure && <FormError>{failure}</FormError>}
      {failure && !answer && (
        <Button look="secondary" disabled={busy} onClick={() => attempt(async () => {})}>
          Try again
        </Button>
      )}
      {notes.length > 0 && <SecurityNotes notes={notes} />}
      {answer?.apps.map((app) => (
        <div
          key={app.domain}
          className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface px-3 py-3"
        >
          <p className="text-sm">
            {app.origins.length > 0 ? (
              app.origins.map((origin) => (
                <span key={origin} className="block">
                  <Address>{origin}</Address>
                </span>
              ))
            ) : (
              <span className="block">No app uses this now.</span>
            )}
            stores its data under <Address>{app.domain}</Address>
          </p>
          {app.targets.length > 0 && (
            <ul className="flex flex-col gap-3">
              {app.targets.map(({ origin, approved }) => (
                <li key={origin} className="flex flex-col gap-2 border-t border-line pt-3">
                  <Address>{origin}</Address>
                  <p className="text-sm">{approved ? 'Allowed' : 'The app asks for this'}</p>
                  {approved ? (
                    <Button
                      look="secondary"
                      disabled={busy}
                      aria-label={`Remove ${origin}`}
                      onClick={() => change(endTarget, { domain: app.domain, origin })}
                    >
                      Remove
                    </Button>
                  ) : (
                    <div className="grid grid-cols-2 gap-3">
                      <Button
                        look="secondary"
                        disabled={busy}
                        aria-label={`Refuse ${origin}`}
                        onClick={() => change(endTarget, { domain: app.domain, origin })}
                      >
                        Refuse
                      </Button>
                      <Button
                        disabled={busy}
                        aria-disabled={!settled}
                        aria-label={`Allow ${origin}`}
                        onClick={() =>
                          settled && change(approveTarget, { domain: app.domain, origin })
                        }
                      >
                        Allow
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          <AnyAddress
            app={app}
            busy={busy}
            asked={asked === app.domain}
            onAsk={(ask) => setAsked(ask ? app.domain : null)}
            onChange={(on) =>
              change(on ? approveTarget : endTarget, { domain: app.domain, origin: anyTarget })
            }
          />
        </div>
      ))}
    </section>
  );
}

function AnyAddress({
  app: { domain, any },
  busy,
  asked,
  onAsk,
  onChange,
}: {
  app: App;
  busy: boolean;
  asked: boolean;
  onAsk: (ask: boolean) => void;
  onChange: (on: boolean) => void;
}) {
  if (any) {
    return (
      <Button
        look="secondary"
        disabled={busy}
        aria-label={`Ask again for ${domain}`}
        onClick={() => onChange(false)}
      >
        Ask me for each address
      </Button>
    );
  }
  if (!asked) {
    return (
      <Button
        look="secondary"
        disabled={busy}
        aria-label={`Allow any address for ${domain}`}
        onClick={() => onAsk(true)}
      >
        Allow any address…
      </Button>
    );
  }
  return (
    <>
      <p>
        The app can then call every address on the internet without asking you. A mistake in it
        could send what it knows to anyone.
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Button look="secondary" disabled={busy} autoFocus onClick={() => onAsk(false)}>
          Cancel
        </Button>
        <Button disabled={busy} onClick={() => onChange(true)}>
          Allow all
        </Button>
      </div>
    </>
  );
}
