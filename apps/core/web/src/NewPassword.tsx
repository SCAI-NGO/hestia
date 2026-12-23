// SPDX-License-Identifier: AGPL-3.0-only
import { Failure, Field } from 'hestia-ui';
import { normalised } from './opaque.ts';

const minimumLength = 12;

/** The new password from a form with the fields below. */
export function readNewPassword(value: (name: string) => string): string {
  const password = normalised(value('password'));
  // Only here: the server never sees the password, so it cannot check its length.
  if ([...password].length < minimumLength) {
    throw new Failure('password_short', `The password needs at least ${minimumLength} characters.`);
  }
  if (password !== normalised(value('passwordAgain'))) {
    throw new Failure('password_mismatch', 'The two passwords are different.');
  }
  return password;
}

export function NewPasswordFields({ errorAt }: { errorAt: (name: string) => string | undefined }) {
  return (
    <>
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
        This password signs you in. It does not unlock your apps' data: each app keeps its own key.
      </p>
    </>
  );
}
