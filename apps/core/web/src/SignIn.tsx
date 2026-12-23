// SPDX-License-Identifier: AGPL-3.0-only
import type { AuthState } from 'hestia-protocol';
import { Button, Failure, Field, FormError, Page, useForm } from 'hestia-ui';
import i18next from 'i18next';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { loadOpaque, signIn } from './opaque.ts';

const noCookies = (text: 'noCookies' | 'noCookiesAtSetup') =>
  new Failure('no_cookies', i18next.t(`signIn.${text}`));

/** `justSetUp`: the account was made a moment ago, which should have signed the person in. */
export function SignIn({
  justSetUp,
  onDone,
}: {
  justSetUp: boolean;
  onDone: () => Promise<AuthState | null>;
}) {
  const { t } = useTranslation();
  useEffect(() => void loadOpaque().catch(() => {}), []);
  const { form, busy, errorAt, failure } = useForm(
    async (value) => {
      await signIn(value('username'), value('password'));
      const state = await onDone();
      if (state && !state.signedIn) {
        throw noCookies('noCookies');
      }
    },
    justSetUp ? noCookies('noCookiesAtSetup') : null,
  );

  return (
    <Page title={t('signIn.title')}>
      <form {...form} className="flex flex-col gap-4">
        <Field
          label={t('username')}
          name="username"
          autoComplete="username"
          error={errorAt('username')}
        />
        <Field
          label={t('password.label')}
          name="password"
          type="password"
          autoComplete="current-password"
          error={errorAt('password')}
        />
        {failure && <FormError>{failure.message}</FormError>}
        <Button type="submit" disabled={busy}>
          {t(busy ? 'signIn.busy' : 'signIn.title')}
        </Button>
      </form>
    </Page>
  );
}
