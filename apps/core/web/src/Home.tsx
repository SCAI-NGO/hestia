// SPDX-License-Identifier: AGPL-3.0-only
import { Button, FormError, Page, useForm } from 'hestia-ui';
import { Apps } from './Apps.tsx';
import { signOut } from './api.ts';
import { Homes } from './Homes.tsx';
import { Targets } from './Targets.tsx';

export function Home({ username, onDone }: { username: string; onDone: () => Promise<unknown> }) {
  const { form, busy, failure } = useForm(async () => {
    await signOut();
    await onDone();
  });

  return (
    <Page title="You are signed in">
      <p>
        Your username is <strong className="font-medium break-words text-text">{username}</strong>.
      </p>
      <Apps onSignedOut={onDone} />
      <Targets onSignedOut={onDone} />
      <Homes onSignedOut={onDone} />
      <form {...form} className="flex flex-col gap-4">
        {failure && <FormError>{failure.message}</FormError>}
        <Button type="submit" look="secondary" disabled={busy}>
          Sign out
        </Button>
      </form>
    </Page>
  );
}
