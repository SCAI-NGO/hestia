// SPDX-License-Identifier: AGPL-3.0-only
import type { Overview } from 'hestia-sidecar/src/wire.ts';
import { Button, Field, FormError, post } from 'hestia-ui';
import { useState } from 'react';
import { mustMatch } from './Enter.tsx';
import { cardClass, Section, useSend, WarningSign } from './parts.tsx';

/** What in this setup is not fully safe, and what can be changed about it here. */
export function Security({ overview }: { overview: Overview }) {
  return (
    <>
      <Notes notes={overview.notes} />
      <AfterRestart asks={overview.asksAfterRestart} />
      <Section title="Certificate">
        <p>
          The certificate your browser shows for these pages must have this SHA-256 fingerprint.
          Another one means that somebody is in between.
        </p>
        <code className="font-mono text-sm break-all text-text">{overview.fingerprint}</code>
      </Section>
      <ChangePassword />
    </>
  );
}

function Notes({ notes }: { notes: Overview['notes'] }) {
  if (notes.length === 0) {
    return (
      <Section title="Open notes">
        <p>No open notes.</p>
      </Section>
    );
  }
  return (
    <Section title="Open notes">
      <ul className="flex flex-col gap-3">
        {notes.map(({ id, degree, what, why, steps }) => (
          <li
            key={id}
            className={`flex flex-col gap-3 rounded-[10px] border-2 bg-surface px-3 py-3 ${degree === 'red' ? 'border-danger' : 'border-line'}`}
          >
            <h3 className="flex gap-3 font-medium text-text">
              <WarningSign degree={degree} />
              <span className="min-w-0">
                <span className="sr-only">
                  {degree === 'red' ? 'Not safe: ' : 'Could be stricter: '}
                </span>
                {what}
              </span>
            </h3>
            <p>{why}</p>
            <div>
              <p className="font-medium text-text">How to close it</p>
              <ol className="ml-5 list-decimal">
                {steps.map((step) => (
                  <li key={step} className="mt-1 pl-1">
                    {step}
                  </li>
                ))}
              </ol>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function AfterRestart({ asks }: { asks: boolean }) {
  const [changing, setChanging] = useState(false);
  const { form, busy, errorAt, failure } = useSend(
    (value) => post('/api/restart', { password: value('password'), on: !asks }),
    () => setChanging(false),
  );
  return (
    <Section title="Ask for the password after a restart">
      <p>
        {asks
          ? 'On. The keys on this computer are encrypted with your password. After a restart your apps cannot reach it until you sign in here.'
          : 'Off. After a restart the program is there again by itself. Its keys lie readable on the disk for that.'}
      </p>
      {changing ? (
        <form {...form} className={cardClass}>
          {asks && <p>The keys will lie readable on this computer's disk.</p>}
          <Field
            label="Password"
            name="password"
            type="password"
            autoFocus
            autoComplete="current-password"
            error={errorAt('password')}
          />
          {failure && <FormError>{failure.message}</FormError>}
          <div className="grid grid-cols-2 gap-3">
            <Button look="secondary" disabled={busy} onClick={() => setChanging(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {asks ? 'Turn off' : 'Turn on'}
            </Button>
          </div>
        </form>
      ) : (
        <Button look="secondary" onClick={() => setChanging(true)}>
          {asks ? 'Turn off…' : 'Turn on…'}
        </Button>
      )}
    </Section>
  );
}

const fields = {
  password_wrong: 'current',
  password_short: 'password',
  password_mismatch: 'passwordAgain',
};

function ChangePassword() {
  const [state, setState] = useState<'closed' | 'open' | 'done'>('closed');
  const { form, busy, errorAt, failure } = useSend(
    async (value) => {
      mustMatch(value('password'), value('passwordAgain'));
      await post('/api/password', { password: value('current'), newPassword: value('password') });
    },
    () => setState('done'),
    fields,
  );
  if (state !== 'open') {
    return (
      <Section title="Your password">
        {state === 'done' && (
          <p role="status">Your password is changed. Other browsers have been signed out.</p>
        )}
        <Button look="secondary" onClick={() => setState('open')}>
          Change password
        </Button>
      </Section>
    );
  }
  return (
    <Section title="Your password">
      <form {...form} className={cardClass}>
        <Field
          label="Current password"
          name="current"
          type="password"
          autoFocus
          autoComplete="current-password"
          error={errorAt('current')}
        />
        <Field
          label="New password"
          name="password"
          type="password"
          autoComplete="new-password"
          hint="At least 12 characters."
          error={errorAt('password')}
        />
        <Field
          label="New password again"
          name="passwordAgain"
          type="password"
          autoComplete="new-password"
          error={errorAt('passwordAgain')}
        />
        {failure && <FormError>{failure.message}</FormError>}
        <div className="grid grid-cols-2 gap-3">
          <Button look="secondary" disabled={busy} onClick={() => setState('closed')}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            Change
          </Button>
        </div>
      </form>
    </Section>
  );
}
