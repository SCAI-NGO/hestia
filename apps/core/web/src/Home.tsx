// SPDX-License-Identifier: AGPL-3.0-only
import { Apps } from './Apps.tsx';
import { signOut } from './api.ts';
import { Button, FormError, Page } from './components.tsx';
import { Homes } from './Homes.tsx';
import { useForm } from './useForm.ts';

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
