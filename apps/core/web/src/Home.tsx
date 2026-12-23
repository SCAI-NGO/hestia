// SPDX-License-Identifier: AGPL-3.0-only
import type { AuthState } from 'hestia-protocol';
import { Button, dayOf, Filled, FormError, Page, useForm } from 'hestia-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Apps } from './Apps.tsx';
import { signOut } from './api.ts';
import { Homes } from './Homes.tsx';
import { Password } from './Password.tsx';
import { Server } from './Server.tsx';
import { Stored } from './Stored.tsx';
import { Targets } from './Targets.tsx';

const linkClass =
  'flex min-h-11 items-center justify-center rounded-[10px] border border-line bg-surface-2 px-4 text-text focus-visible:outline-2 focus-visible:outline-accent';

export function Home({ state, onDone }: { state: AuthState; onDone: () => Promise<unknown> }) {
  const { username = '', managesPeople, isAdmin, deletedFrom, appUrl } = state;
  const { t } = useTranslation();
  /** Counts up when an app's data was deleted: with it went the app's access, so the lists start afresh. */
  const [deletions, setDeletions] = useState(0);
  const { form, busy, failure } = useForm(async () => {
    await signOut();
    await onDone();
  });

  return (
    <Page title={t('home.title')}>
      <p>
        <Filled
          text={t('home.username')}
          parts={{
            name: <strong className="font-medium break-words text-text">{username}</strong>,
          }}
        />
      </p>
      {deletedFrom !== undefined && (
        <FormError>{t('home.removed', { day: dayOf(deletedFrom) })}</FormError>
      )}
      {(appUrl || managesPeople) && (
        <nav className="flex flex-col gap-3">
          {appUrl && (
            <a href={appUrl} className={linkClass}>
              {t('home.open', { address: new URL(appUrl).host })}
            </a>
          )}
          {managesPeople && (
            <a href="/people" className={linkClass}>
              {t('people.title')}
            </a>
          )}
        </nav>
      )}
      <Apps key={deletions} onSignedOut={onDone} />
      {deletedFrom === undefined && (
        <>
          <Targets key={`targets-${deletions}`} onSignedOut={onDone} />
          <Homes onSignedOut={onDone} />
        </>
      )}
      <Stored
        mayDelete={deletedFrom === undefined}
        onSignedOut={onDone}
        onDeleted={() => setDeletions((n) => n + 1)}
      />
      {deletedFrom === undefined && <Password username={username} />}
      {isAdmin && <Server />}
      <form {...form} className="flex flex-col gap-4">
        {failure && <FormError>{failure.message}</FormError>}
        <Button type="submit" look="secondary" disabled={busy}>
          {t('home.signOut')}
        </Button>
      </form>
    </Page>
  );
}
