// SPDX-License-Identifier: AGPL-3.0-only
import { Button, Failure, Field, FormError, Page, WarningSign } from 'hestia-ui';
import i18next from 'i18next';
import { useTranslation } from 'react-i18next';
import { useSend } from './parts.tsx';
import { enter } from './request.ts';

/** Before anybody has signed in, only the address tells. */
function NotEncrypted() {
  const { t } = useTranslation();
  const { protocol, hostname } = location;
  if (protocol === 'https:' || hostname === 'localhost' || hostname === '127.0.0.1') return null;
  return (
    <p className="flex gap-3 rounded-[10px] border-2 border-danger bg-surface px-3 py-2 text-text">
      <WarningSign degree="red" />
      <span>{t('enter.notEncrypted')}</span>
    </p>
  );
}

export function mustMatch(password: string, again: string): void {
  if (password !== again) {
    throw new Failure('password_mismatch', i18next.t('password.mismatch'));
  }
}

export function SetUp() {
  const { t } = useTranslation();
  const { form, busy, errorAt, failure } = useSend(async (value) => {
    mustMatch(value('password'), value('passwordAgain'));
    await enter('/api/setup', { code: value('code'), password: value('password') });
  });
  return (
    <Page title={t('enter.setUpTitle')}>
      <p>{t('enter.setUpIntro')}</p>
      <NotEncrypted />
      <form {...form} className="flex flex-col gap-4">
        <Field
          label={t('enter.code')}
          name="code"
          mono
          autoComplete="off"
          hint={t('enter.codeHint')}
          error={errorAt('code')}
        />
        <Field
          label={t('password.label')}
          name="password"
          type="password"
          autoComplete="new-password"
          hint={t('enter.passwordHint')}
          error={errorAt('password')}
        />
        <Field
          label={t('password.again')}
          name="passwordAgain"
          type="password"
          autoComplete="new-password"
          error={errorAt('passwordAgain')}
        />
        {failure && <FormError>{failure.message}</FormError>}
        <Button type="submit" disabled={busy}>
          {t(busy ? 'enter.settingUp' : 'enter.setUp')}
        </Button>
      </form>
    </Page>
  );
}

/** `locked`: the program has started again and cannot read its keys before somebody signs in. */
export function SignIn({ locked }: { locked: boolean }) {
  const { t } = useTranslation();
  const { form, busy, errorAt, failure } = useSend(async (value) => {
    await enter('/api/sign-in', { password: value('password') });
  });
  return (
    <Page title={t('enter.signIn')}>
      {locked && <p>{t('enter.locked')}</p>}
      <NotEncrypted />
      <form {...form} className="flex flex-col gap-4">
        <Field
          label={t('password.label')}
          name="password"
          type="password"
          autoComplete="current-password"
          error={errorAt('password')}
        />
        {failure && <FormError>{failure.message}</FormError>}
        <Button type="submit" disabled={busy}>
          {t(busy ? 'enter.signingIn' : 'enter.signIn')}
        </Button>
      </form>
    </Page>
  );
}
