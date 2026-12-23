// SPDX-License-Identifier: AGPL-3.0-only
import { Button, Field, FormError, Page, useForm } from 'hestia-ui';
import { useEffect } from 'react';
import { NewPasswordFields, readNewPassword } from './NewPassword.tsx';
import { createAccount, loadOpaque } from './opaque.ts';

// The setup token stands before the username: password managers leave it alone.
const notForManagers = {
  'data-1p-ignore': 'true',
  'data-bwignore': 'true',
  'data-lpignore': 'true',
};

export function Setup({ onDone }: { onDone: () => Promise<unknown> }) {
  useEffect(() => void loadOpaque().catch(() => {}), []);
  const { form, busy, errorAt, failure } = useForm(async (value) => {
    const password = readNewPassword(value);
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
        <NewPasswordFields errorAt={errorAt} />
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
