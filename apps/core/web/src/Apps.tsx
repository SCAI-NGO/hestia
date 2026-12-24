// SPDX-License-Identifier: AGPL-3.0-only
import type { ConnectedApps } from 'hestia-protocol';
import { Address, asFailure, Button, dayOf, Filled, FormError } from 'hestia-ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { readApps, removeApp } from './api.ts';

type App = ConnectedApps['apps'][number];

const keyOf = ({ origin, domain }: App) => `${origin} ${domain}`;

/** The apps the person has let in, each with a way to remove it. `onSignedOut` is called if they are signed out by now. */
export function Apps({ onSignedOut }: { onSignedOut: () => Promise<unknown> }) {
  const { t } = useTranslation();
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
        {t('apps.title')}
      </h2>
      {failure && <FormError>{failure}</FormError>}
      {failure && !apps && (
        <Button look="secondary" disabled={busy} onClick={load}>
          {t('ui.tryAgain')}
        </Button>
      )}
      {apps?.length === 0 && <p>{t('apps.none')}</p>}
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
                  <Filled
                    text={t('apps.name')}
                    parts={{
                      name: <bdi className="text-text">{app.appName}</bdi>,
                      domain: <Address>{app.domain}</Address>,
                    }}
                  />
                </p>
                <p className="text-sm">
                  {app.connections > 1
                    ? t('apps.sinceIn', { day: dayOf(app.since), count: app.connections })
                    : t('apps.since', { day: dayOf(app.since) })}
                </p>
              </div>
              {asked === keyOf(app) ? (
                <>
                  <p>{t('apps.removeMeans')}</p>
                  <div className="grid grid-cols-2 gap-3">
                    <Button look="secondary" disabled={busy} onClick={() => setAsked(null)}>
                      {t('ui.keep')}
                    </Button>
                    <Button autoFocus disabled={busy} onClick={() => remove(app)}>
                      {t('ui.remove')}
                    </Button>
                  </div>
                </>
              ) : (
                <Button
                  look="secondary"
                  disabled={busy}
                  aria-label={t('ui.removeOne', { name: app.origin })}
                  onClick={() => setAsked(keyOf(app))}
                >
                  {t('ui.removeAsk')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
