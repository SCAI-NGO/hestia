// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect } from 'react';
import { Button, Field, FormError, Page } from './components.tsx';
import { loadOpaque, signIn } from './opaque.ts';
import { useForm } from './useForm.ts';

export function SignIn({ onDone }: { onDone: () => Promise<void> }) {
  useEffect(() => void loadOpaque().catch(() => {}), []);
  const { form, busy, errorAt, failure } = useForm(async (value) => {
    await signIn(value('username'), value('password'));
    await onDone();
  });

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
