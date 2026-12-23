// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect } from 'react';
import { Failure } from './api.ts';
import { Button, Field, FormError, Page } from './components.tsx';
import { createAccount, loadOpaque, normalised } from './opaque.ts';
import { useForm } from './useForm.ts';

const minimumLength = 12;

// The setup token stands before the username: password managers leave it alone.
const notForManagers = {
  'data-1p-ignore': 'true',
  'data-bwignore': 'true',
  'data-lpignore': 'true',
};

export function Setup({ onDone }: { onDone: () => Promise<unknown> }) {
  useEffect(() => void loadOpaque().catch(() => {}), []);
  const { form, busy, errorAt, failure } = useForm(async (value) => {
    const password = normalised(value('password'));
    // Only here: the server never sees the password, so it cannot check its length.
    if ([...password].length < minimumLength) {
      throw new Failure(
        'password_short',
        `The password needs at least ${minimumLength} characters.`,
      );
    }
    if (password !== normalised(value('passwordAgain'))) {
      throw new Failure('password_mismatch', 'The two passwords are different.');
    }
    await createAccount(value('setupToken').trim(), value('username'), password);
    await onDone();
  });

  return (
    <Page title="Create your account">
      <p>This server is new. Whoever has its setup token creates its account.</p>
      <form {...form} className="flex flex-col gap-4">
        <Field
          label="Setup token"
          name="setupToken"
          autoComplete="off"
          mono
          hint="It is in the server's log. Each start of the server makes a new one."
          error={errorAt('setupToken')}
          {...notForManagers}
        />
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
          autoComplete="new-password"
          hint={`At least ${minimumLength} characters.`}
          error={errorAt('password')}
        />
        <Field
          label="Password again"
          name="passwordAgain"
          type="password"
          autoComplete="new-password"
          error={errorAt('passwordAgain')}
        />
        <p className="text-sm">
          This password signs you in. It does not unlock your apps' data: each app keeps its own
          key.
        </p>
        {failure && (
          <FormError>
            {failure.message}
            {failure.code === 'already_set_up' && (
              <>
                {' '}
                <a
                  href={`/sign-in${location.search}`}
                  className="text-accent-text underline underline-offset-4"
                >
                  Sign in
                </a>
              </>
            )}
          </FormError>
        )}
        <Button type="submit" disabled={busy}>
          {busy ? 'Creating the account…' : 'Create account'}
        </Button>
      </form>
    </Page>
  );
}
