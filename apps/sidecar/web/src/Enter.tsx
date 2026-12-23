// SPDX-License-Identifier: AGPL-3.0-only
import { Button, Failure, Field, FormError, Page, WarningSign } from 'hestia-ui';
import { useSend } from './parts.tsx';
import { enter } from './request.ts';

/** Before anybody has signed in, only the address tells. */
function NotEncrypted() {
  const { protocol, hostname } = location;
  if (protocol === 'https:' || hostname === 'localhost' || hostname === '127.0.0.1') return null;
  return (
    <p className="flex gap-3 rounded-[10px] border-2 border-danger bg-surface px-3 py-2 text-text">
      <WarningSign degree="red" />
      <span>
        This page came without HTTPS. Other devices in your network can read the password you type.
      </span>
    </p>
  );
}

export function mustMatch(password: string, again: string): void {
  if (password !== again) {
    throw new Failure('password_mismatch', 'The two passwords are not the same.');
  }
}

export function SetUp() {
  const { form, busy, errorAt, failure } = useSend(async (value) => {
    mustMatch(value('password'), value('passwordAgain'));
    await enter('/api/setup', { code: value('code'), password: value('password') });
  });
  return (
    <Page title="Set up your home link">
      <p>
        This program lets your apps use services at your home from anywhere. Choose a password, so
        that only you decide what they may use.
      </p>
      <NotEncrypted />
      <form {...form} className="flex flex-col gap-4">
        <Field
          label="Setup code"
          name="code"
          mono
          autoComplete="off"
          hint="You find it in the log of this program."
          error={errorAt('code')}
        />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          hint="At least 12 characters. It cannot be reset without setting everything up again."
          error={errorAt('password')}
        />
        <Field
          label="Password again"
          name="passwordAgain"
          type="password"
          autoComplete="new-password"
          error={errorAt('passwordAgain')}
        />
        {failure && <FormError>{failure.message}</FormError>}
        <Button type="submit" disabled={busy}>
          {busy ? 'Setting up…' : 'Set up'}
        </Button>
      </form>
    </Page>
  );
}

/** `locked`: the program has started again and cannot read its keys before somebody signs in. */
export function SignIn({ locked }: { locked: boolean }) {
  const { form, busy, errorAt, failure } = useSend(async (value) => {
    await enter('/api/sign-in', { password: value('password') });
  });
  return (
    <Page title="Sign in">
      {locked && (
        <p>
          The program has started again and needs your password. Until then your apps cannot reach
          this computer.
        </p>
      )}
      <NotEncrypted />
      <form {...form} className="flex flex-col gap-4">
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
