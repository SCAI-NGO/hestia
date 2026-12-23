// SPDX-License-Identifier: AGPL-3.0-only
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Failure } from './api.ts';

/** The field to look at again, by the error's code. */
const fieldOf: Record<string, string> = {
  setup_token_wrong: 'setupToken',
  bad_username: 'username',
  password_short: 'password',
  password_mismatch: 'passwordAgain',
  login_failed: 'password',
};

/**
 * Sending a form: once at a time, and after an error the focus goes to the field it is about, or else to the button,
 * to try again. The inputs keep their values themselves, so whatever a password manager puts in is sent.
 */
export function useForm(send: (value: (name: string) => string) => Promise<void>) {
  const ref = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const field = failure && fieldOf[failure.code];

  useEffect(() => {
    if (!failure) return;
    const name = fieldOf[failure.code];
    const target = name
      ? ref.current?.querySelector<HTMLInputElement>(`input[name="${name}"]`)
      : ref.current?.querySelector<HTMLButtonElement>('button[type="submit"]');
    target?.focus();
    if (target instanceof HTMLInputElement) target.select();
  }, [failure]);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setFailure(null);
    try {
      await send((name) => String(values.get(name) ?? ''));
    } catch (error) {
      if (!(error instanceof Failure)) console.error(error);
      setFailure(
        error instanceof Failure
          ? error
          : new Failure('internal', 'Something went wrong. Reload the page and try again.'),
      );
    }
    setBusy(false);
  };

  return {
    form: { ref, onSubmit },
    busy,
    /** What to show at the field `name`. */
    errorAt: (name: string) => (failure && field === name ? failure.message : undefined),
    /** What belongs to no field. */
    failure: field ? null : failure,
  };
}
