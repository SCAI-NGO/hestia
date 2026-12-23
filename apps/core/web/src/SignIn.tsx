// SPDX-License-Identifier: AGPL-3.0-only
import type { AuthState } from 'hestia-protocol';
import { useEffect } from 'react';
import { Failure } from './api.ts';
import { Button, Field, FormError, Page } from './components.tsx';
import { loadOpaque, signIn } from './opaque.ts';
import { useForm } from './useForm.ts';

const noCookies = (before: string, after: string) =>
  new Failure(
    'no_cookies',
    `${before}, but your browser does not keep you signed in. This site needs cookies: allow them and sign in${after}.`,
  );

/** `justSetUp`: the account was made a moment ago, which should have signed the person in. */
export function SignIn({
  justSetUp,
  onDone,
}: {
  justSetUp: boolean;
  onDone: () => Promise<AuthState | null>;
}) {
  useEffect(() => void loadOpaque().catch(() => {}), []);
  const { form, busy, errorAt, failure } = useForm(
    async (value) => {
      await signIn(value('username'), value('password'));
      const state = await onDone();
      if (state && !state.signedIn) {
        throw noCookies('Your password is right', ' again');
      }
    },
    justSetUp ? noCookies('Your account is there', '') : null,
  );

  return (
    <Page title="Sign in">
      <form {...form} className="flex flex-col gap-4">
        <Field
          label="Username"
          name="username"
          autoComplete="username"
          error={errorAt('username')}
        />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          error={errorAt('password')}
        />
        {failure && <FormError>{failure.message}</FormError>}
        <Button type="submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
    </Page>
  );
}
