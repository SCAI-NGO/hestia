// SPDX-License-Identifier: AGPL-3.0-only
import type { JoinDetails } from 'hestia-protocol';
import {
  asFailure,
  BrandName,
  Button,
  type Failure,
  Field,
  Filled,
  FormError,
  Page,
  useForm,
} from 'hestia-ui';
import { useCallback, useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { readInvitation } from './api.ts';
import { NewPasswordFields, readNewPassword } from './NewPassword.tsx';
import { join, loadOpaque } from './opaque.ts';

interface Props {
  /** What stands behind the # of the link. */
  secret: string;
  /** Who is signed in in this browser. */
  signedInAs: string | undefined;
  onDone: () => Promise<unknown>;
}

/** Where a link from an admin leads: to an account of one's own, or to a new password for it. */
export function Join(props: Props) {
  const { secret } = props;
  const { t } = useTranslation();
  const [details, setDetails] = useState<JoinDetails | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const look = useCallback(async () => {
    setFailure(null);
    try {
      setDetails(await readInvitation(secret));
    } catch (error) {
      setFailure(asFailure(error));
    }
  }, [secret]);
  useEffect(() => void look(), [look]);

  if (failure) {
    // A link that was cut short is none, and trying again does not change that.
    const gone = failure.code === 'invitation_gone' || failure.code === 'bad_request';
    return (
      <Page title={t(gone ? 'join.gone' : 'ui.cannotOpen')}>
        <FormError>{failure.code === 'bad_request' ? t('join.cut') : failure.message}</FormError>
        {gone ? (
          <a href="/" className="text-accent-text underline underline-offset-4">
            {t('join.haveAccount')}
          </a>
        ) : (
          <Button onClick={look}>{t('ui.tryAgain')}</Button>
        )}
      </Page>
    );
  }
  return details && <JoinForm {...props} details={details} />;
}

function JoinForm({ secret, signedInAs, onDone, details }: Props & { details: JoinDetails }) {
  const { renews, username } = details;
  const { t } = useTranslation();
  const brand = useContext(BrandName);
  useEffect(() => void loadOpaque().catch(() => {}), []);
  const { form, busy, errorAt, failure } = useForm(async (value) => {
    await join(secret, value('username'), readNewPassword(value));
    // The link is used up. Nothing leads back to it.
    history.replaceState(null, '', '/');
    await onDone();
  });

  return (
    <Page title={t(renews ? 'join.renewTitle' : 'createTitle')}>
      {renews ? (
        <p>
          <Filled
            text={t('join.renewIntro')}
            parts={{
              name: <strong className="font-medium break-words text-text">{username}</strong>,
            }}
          />
        </p>
      ) : (
        <p>{t('join.intro', { server: brand })}</p>
      )}
      {signedInAs !== undefined && (
        <FormError>{t('join.signedInAs', { name: signedInAs })}</FormError>
      )}
      <form {...form} className="flex flex-col gap-4">
        <Field
          label={t('username')}
          name="username"
          autoComplete="username"
          defaultValue={username}
          readOnly={renews}
          error={errorAt('username')}
          {...(!renews && { hint: t('join.usernameHint') })}
        />
        <NewPasswordFields errorAt={errorAt} />
        {failure && <FormError>{failure.message}</FormError>}
        <Button type="submit" disabled={busy}>
          {t(busy ? 'ui.oneMoment' : renews ? 'join.renew' : 'createAccount')}
        </Button>
      </form>
    </Page>
  );
}
