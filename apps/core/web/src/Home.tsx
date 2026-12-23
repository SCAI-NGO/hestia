// SPDX-License-Identifier: AGPL-3.0-only
import type { AuthState } from 'hestia-protocol';
import { Button, FormError, Page, useForm } from 'hestia-ui';
import { Apps } from './Apps.tsx';
import { signOut } from './api.ts';
import { dayOf } from './day.ts';
import { Homes } from './Homes.tsx';
import { Targets } from './Targets.tsx';

const linkClass =
  'flex min-h-11 items-center justify-center rounded-[10px] border border-line bg-surface-2 px-4 text-text focus-visible:outline-2 focus-visible:outline-accent';

export function Home({ state, onDone }: { state: AuthState; onDone: () => Promise<unknown> }) {
  const { username = '', managesPeople, deletedFrom, appUrl } = state;
  const { form, busy, failure } = useForm(async () => {
    await signOut();
    await onDone();
  });

  return (
    <Page title="You are signed in">
      <p>
        Your username is <strong className="font-medium break-words text-text">{username}</strong>.
      </p>
      {deletedFrom !== undefined && (
        <FormError>
          An admin has removed this account. Until {dayOf(deletedFrom)} your apps can still read
          what you have stored, so open them and take it with you. They can't save anything new.
          After that day it is deleted.
        </FormError>
      )}
      {(appUrl || managesPeople) && (
        <nav className="flex flex-col gap-3">
          {appUrl && (
            <a href={appUrl} className={linkClass}>
              Open {new URL(appUrl).host}
            </a>
          )}
          {managesPeople && (
            <a href="/people" className={linkClass}>
              People
            </a>
          )}
        </nav>
      )}
      <Apps onSignedOut={onDone} />
      {deletedFrom === undefined && (
        <>
          <Targets onSignedOut={onDone} />
          <Homes onSignedOut={onDone} />
        </>
      )}
      <form {...form} className="flex flex-col gap-4">
        {failure && <FormError>{failure.message}</FormError>}
        <Button type="submit" look="secondary" disabled={busy}>
          Sign out
        </Button>
      </form>
    </Page>
  );
}
