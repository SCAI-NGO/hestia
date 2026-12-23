// SPDX-License-Identifier: AGPL-3.0-only
import type { JoinDetails } from 'hestia-protocol';
import {
  asFailure,
  BrandName,
  Button,
  type Failure,
  Field,
  FormError,
  Page,
  useForm,
} from 'hestia-ui';
import { useCallback, useContext, useEffect, useState } from 'react';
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
      <Page title={gone ? 'This link does not work' : 'This page could not be opened'}>
        <FormError>
          {failure.code === 'bad_request'
            ? 'A part of the link is missing. Open it again, or ask for a new one.'
            : failure.message}
        </FormError>
        {gone ? (
          <a href="/" className="text-accent-text underline underline-offset-4">
            I have an account here
          </a>
        ) : (
          <Button onClick={look}>Try again</Button>
        )}
      </Page>
    );
  }
  return details && <JoinForm {...props} details={details} />;
}

function JoinForm({ secret, signedInAs, onDone, details }: Props & { details: JoinDetails }) {
  const { renews, username } = details;
  const brand = useContext(BrandName);
  useEffect(() => void loadOpaque().catch(() => {}), []);
  const { form, busy, errorAt, failure } = useForm(async (value) => {
    await join(secret, value('username'), readNewPassword(value));
    // The link is used up. Nothing leads back to it.
    history.replaceState(null, '', '/');
    await onDone();
  });

  return (
    <Page title={renews ? 'Set a new password' : 'Create your account'}>
      {renews ? (
        <p>
          For your account <strong className="font-medium break-words text-text">{username}</strong>
          . It signs you out everywhere else, and your apps have to be connected again. What you
          have stored stays, and only your apps' own passphrase or recovery key opens it.
        </p>
      ) : (
        <p>
          You were invited to {brand}. Your apps keep their data here, encrypted: nobody else on
          this server can read it, whoever runs it included.
        </p>
      )}
      {signedInAs !== undefined && (
        <FormError>
          You are signed in as {signedInAs} in this browser. If you go on, {signedInAs} is signed
          out here.
        </FormError>
      )}
      <form {...form} className="flex flex-col gap-4">
        <Field
          label="Username"
          name="username"
          autoComplete="username"
          defaultValue={username}
          readOnly={renews}
          error={errorAt('username')}
          {...(!renews && { hint: 'The admins see it. Nobody else does.' })}
        />
        <NewPasswordFields errorAt={errorAt} />
        {failure && <FormError>{failure.message}</FormError>}
        <Button type="submit" disabled={busy}>
          {busy ? 'One moment…' : renews ? 'Set the password' : 'Create account'}
        </Button>
      </form>
    </Page>
  );
}
