// SPDX-License-Identifier: AGPL-3.0-only
import type { ConnectedApps } from 'hestia-protocol';
import { useCallback, useEffect, useRef, useState } from 'react';
import { asFailure, readApps, removeApp } from './api.ts';
import { Address, Button, FormError } from './components.tsx';

type App = ConnectedApps['apps'][number];

const keyOf = ({ origin, domain }: App) => `${origin} ${domain}`;
const dayOf = (seconds: number) =>
  new Date(seconds * 1000).toLocaleDateString('en-GB', { dateStyle: 'long' });

/** The apps the person has let in, each with a way to remove it. `onSignedOut` is called if they are signed out by now. */
export function Apps({ onSignedOut }: { onSignedOut: () => Promise<unknown> }) {
  const [apps, setApps] = useState<readonly App[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  /** The app the person is being asked about. */
  const [asked, setAsked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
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
        setFailure(failure.message);
      }
      setBusy(false);
    },
    [onSignedOut],
  );
  const load = useCallback(() => attempt(async () => setApps(await readApps())), [attempt]);
  useEffect(() => void load(), [load]);

  const remove = (app: App) =>
    attempt(async () => {
      await removeApp(app);
      setApps((all) => all?.filter((other) => other !== app) ?? null);
      setAsked(null);
      // The button that had the focus is gone.
      heading.current?.focus();
    });

  return (
    <section className="flex flex-col gap-3" aria-busy={busy}>
      <h2 ref={heading} tabIndex={-1} className="font-bold text-text outline-none">
        Connected apps
      </h2>
      {failure && <FormError>{failure}</FormError>}
      {failure && !apps && (
        <Button look="secondary" disabled={busy} onClick={load}>
          Try again
        </Button>
      )}
      {apps?.length === 0 && <p>No app can reach your data.</p>}
      {apps && apps.length > 0 && (
        <ul className="flex flex-col gap-3">
          {apps.map((app) => (
            <li
              key={keyOf(app)}
              className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface px-3 py-3"
            >
              <div className="flex flex-col gap-1">
                <Address>{app.origin}</Address>
                <p className="text-sm break-words">
                  Calls itself "<bdi className="text-text">{app.appName}</bdi>" and stores its data
                  under <Address>{app.domain}</Address>
                </p>
                <p className="text-sm">
                  Since {dayOf(app.since)}
                  {app.connections > 1 && `, in ${app.connections} browsers`}
                </p>
              </div>
              {asked === keyOf(app) ? (
                <>
                  <p>
                    This app can no longer reach your data on Hestia, on any of your devices. What
                    it has stored here stays. You are signed out of Hestia in all other browsers, so
                    that none of them can let it in again without your password.
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    <Button look="secondary" disabled={busy} onClick={() => setAsked(null)}>
                      Keep
                    </Button>
                    <Button autoFocus disabled={busy} onClick={() => remove(app)}>
                      Remove
                    </Button>
                  </div>
                </>
              ) : (
                <Button
                  look="secondary"
                  disabled={busy}
                  aria-label={`Remove ${app.origin}`}
                  onClick={() => setAsked(keyOf(app))}
                >
                  Remove…
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
