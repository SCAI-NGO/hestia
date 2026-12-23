// SPDX-License-Identifier: AGPL-3.0-only
import type { Overview } from 'hestia-sidecar/src/wire.ts';
import { Address, Button, Field, FormError } from 'hestia-ui';
import { Confirm, cardClass, Section, useSend } from './parts.tsx';
import { post } from './request.ts';

const states: Record<Overview['line'], { says: string; good?: boolean }> = {
  none: { says: 'Not connected' },
  locked: { says: 'Waiting for the password' },
  offline: { says: 'Hestia cannot be reached at the moment. Trying again.' },
  online: { says: 'Connected', good: true },
  refused: {
    says: 'Hestia no longer knows this computer. End the connection here and make a new code there.',
  },
  replaced: {
    says: 'Another program with the same data has taken over, so this one has stopped. If you did not start one, somebody may have copied the data: end the connection and link your apps again.',
  },
};

/** The way to Hestia, through which the apps come in. */
export function Connection({ overview: { home, line } }: { overview: Overview }) {
  if (!home) return <Connect />;
  const { says, good } = states[line];
  return (
    <Section title="Connection">
      <div className={cardClass}>
        <div className="flex flex-col gap-1">
          <Address>{home.server}</Address>
          <p className="flex items-baseline gap-2 text-sm" role="status">
            <span
              aria-hidden="true"
              className={`size-2 shrink-0 rounded-full ${good ? 'bg-success' : 'bg-warning'}`}
            />
            {says}
          </p>
        </div>
        <Confirm
          label="End connection…"
          name="End the connection with Hestia"
          question="No app can reach this computer any more, and all of them have to be linked again. Your services stay."
          yes="End it"
          onYes={() => post('/api/home/end')}
        />
      </div>
    </Section>
  );
}

function Connect() {
  const { form, busy, errorAt, failure } = useSend((value) =>
    post('/api/home', { code: value('code') }),
  );
  return (
    <Section title="Connect with Hestia">
      <p>Open your account in Hestia, add a home link there, and paste the code it shows you.</p>
      <form {...form} className="flex flex-col gap-3">
        <Field
          label="Code from Hestia"
          name="code"
          mono
          autoComplete="off"
          placeholder="hestia-home:…"
          error={errorAt('code')}
        />
        {failure && <FormError>{failure.message}</FormError>}
        <Button type="submit" disabled={busy}>
          {busy ? 'Connecting…' : 'Connect'}
        </Button>
      </form>
    </Section>
  );
}
