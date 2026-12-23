// SPDX-License-Identifier: AGPL-3.0-only
import { Failure, Field } from 'hestia-ui';
import i18next from 'i18next';
import { useTranslation } from 'react-i18next';
import { normalised } from './opaque.ts';

const minimumLength = 12;

/** The new password from a form with the fields below. */
export function readNewPassword(value: (name: string) => string): string {
  const password = normalised(value('password'));
  // Only here: the server never sees the password, so it cannot check its length.
  if ([...password].length < minimumLength) {
    throw new Failure('password_short', i18next.t('password.short', { least: minimumLength }));
  }
  if (password !== normalised(value('passwordAgain'))) {
    throw new Failure('password_mismatch', i18next.t('password.mismatch'));
  }
  return password;
}

export function NewPasswordFields({ errorAt }: { errorAt: (name: string) => string | undefined }) {
  const { t } = useTranslation();
  return (
    <>
      <Field
        label={t('password.label')}
        name="password"
        type="password"
        autoComplete="new-password"
        hint={t('password.hint', { least: minimumLength })}
        error={errorAt('password')}
      />
      <Field
        label={t('password.again')}
        name="passwordAgain"
        type="password"
        autoComplete="new-password"
        error={errorAt('passwordAgain')}
      />
      <p className="text-sm">{t('password.meaning')}</p>
    </>
  );
}
