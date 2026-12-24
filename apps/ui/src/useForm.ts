// SPDX-License-Identifier: AGPL-3.0-only
import { type FormEvent, useLayoutEffect, useRef, useState } from 'react';
import { asFailure } from './failure.ts';
import type { Failure } from './request.ts';

/** The field to look at again, by the error's code. */
const fieldOf: Record<string, string> = {
  setup_token_wrong: 'setupToken',
  bad_username: 'username',
  username_taken: 'username',
  password_short: 'password',
  password_mismatch: 'passwordAgain',
  login_failed: 'password',
  setup_code_wrong: 'code',
  code_malformed: 'code',
  code_plain_http: 'code',
  code_unreachable: 'code',
  code_gone: 'code',
  code_elsewhere: 'code',
  password_wrong: 'password',
  bad_name: 'name',
  name_taken: 'name',
  bad_address: 'address',
  bad_class: 'class',
  bad_header: 'key',
};

/**
 * Sending a form: once at a time, and after an error the focus goes to the field it is about, or else to the button,
 * to try again. `initial` is an error from before the form appeared, `fields` names other fields than usual (one object,
 * not a new one each time). The inputs keep their values themselves, so whatever a password manager puts in is sent.
 */
export function useForm(
  send: (value: (name: string) => string) => Promise<void>,
  initial: Failure | null = null,
  fields = fieldOf,
) {
  const ref = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(initial);
  const field = failure && fields[failure.code];

  // Before the error is painted, or it could take the focus from where someone has gone in the meantime.
  useLayoutEffect(() => {
    if (!failure) return;
    const name = fields[failure.code];
    const target = name
      ? ref.current?.querySelector<HTMLInputElement>(`input[name="${name}"]`)
      : ref.current?.querySelector<HTMLButtonElement>('button[type="submit"]');
    target?.focus();
    if (target instanceof HTMLInputElement) target.select();
  }, [failure, fields]);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setFailure(null);
    try {
      await send((name) => String(values.get(name) ?? ''));
    } catch (error) {
      setFailure(asFailure(error));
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
