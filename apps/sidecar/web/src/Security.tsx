// SPDX-License-Identifier: AGPL-3.0-only
import type { Overview } from 'hestia-sidecar/src/wire.ts';
import { Button, Field, FormError, listOf, SecurityNotes } from 'hestia-ui';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { mustMatch } from './Enter.tsx';
import { cardClass, Section, useSend } from './parts.tsx';
import { enter, post } from './request.ts';

/** What in this setup is not fully safe, and what can be changed about it here. */
export function Security({ overview }: { overview: Overview }) {
  const { t } = useTranslation();
  return (
    <>
      <Notes notes={overview.notes} />
      <AfterRestart asks={overview.asksAfterRestart} />
      <Section title={t('security.certificate')}>
        <p>{t('security.certificateMeans')}</p>
        <code className="font-mono text-sm break-all text-text">{overview.fingerprint}</code>
      </Section>
      <ChangePassword />
    </>
  );
}

type Note = Overview['notes'][number];

/** The words for what the program has found. */
function saidOf({ id, degree, names = [] }: Note, t: TFunction) {
  const stepsOf = {
    plain_http: ['step1', 'step2', 'step3', 'step4'],
    proxy_any: ['step1', 'step2'],
    keys_readable: ['step1', 'step2', 'step3'],
    plain_service: ['step1', 'step2'],
  } as const;
  return {
    id,
    degree,
    what: t(`notes.${id}.what`, { names: listOf(names.map((name) => `"${name}"`)) }),
    why: t(`notes.${id}.why`),
    // Not every note has as many steps, which the compiler cannot follow.
    steps: stepsOf[id].map((step) => t(`notes.${id}.${step}` as 'notes.plain_http.step1')),
  };
}

function Notes({ notes }: { notes: readonly Note[] }) {
  const { t } = useTranslation();
  if (notes.length === 0) {
    return (
      <Section title={t('security.notes')}>
        <p>{t('security.noNotes')}</p>
      </Section>
    );
  }
  return (
    <Section title={t('security.notes')}>
      <SecurityNotes notes={notes.map((note) => saidOf(note, t))} />
    </Section>
  );
}

function AfterRestart({ asks }: { asks: boolean }) {
  const { t } = useTranslation();
  const [changing, setChanging] = useState(false);
  const { form, busy, errorAt, failure } = useSend(
    (value) => post('/api/restart', { password: value('password'), on: !asks }),
    () => setChanging(false),
  );
  return (
    <Section title={t('security.restart')}>
      <p>{t(asks ? 'security.restartOn' : 'security.restartOff')}</p>
      {changing ? (
        <form {...form} className={cardClass}>
          {asks && <p>{t('security.restartOffMeans')}</p>}
          <Field
            label={t('password.label')}
            name="password"
            type="password"
            autoFocus
            autoComplete="current-password"
            error={errorAt('password')}
          />
          {failure && <FormError>{failure.message}</FormError>}
          <div className="grid grid-cols-2 gap-3">
            <Button look="secondary" disabled={busy} onClick={() => setChanging(false)}>
              {t('ui.cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {t(asks ? 'security.turnOff' : 'security.turnOn')}
            </Button>
          </div>
        </form>
      ) : (
        <Button look="secondary" onClick={() => setChanging(true)}>
          {t(asks ? 'security.turnOffAsk' : 'security.turnOnAsk')}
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
  const { t } = useTranslation();
  const [state, setState] = useState<'closed' | 'open' | 'done'>('closed');
  const { form, busy, errorAt, failure } = useSend(
    async (value) => {
      mustMatch(value('password'), value('passwordAgain'));
      await enter('/api/password', { password: value('current'), newPassword: value('password') });
    },
    () => setState('done'),
    fields,
  );
  if (state !== 'open') {
    return (
      <Section title={t('security.password')}>
        {state === 'done' && <p role="status">{t('security.changed')}</p>}
        <Button look="secondary" onClick={() => setState('open')}>
          {t('security.changePassword')}
        </Button>
      </Section>
    );
  }
  return (
    <Section title={t('security.password')}>
      <form {...form} className={cardClass}>
        <Field
          label={t('password.current')}
          name="current"
          type="password"
          autoFocus
          autoComplete="current-password"
          error={errorAt('current')}
        />
        <Field
          label={t('password.new')}
          name="password"
          type="password"
          autoComplete="new-password"
          hint={t('password.hint')}
          error={errorAt('password')}
        />
        <Field
          label={t('password.newAgain')}
          name="passwordAgain"
          type="password"
          autoComplete="new-password"
          error={errorAt('passwordAgain')}
        />
        {failure && <FormError>{failure.message}</FormError>}
        <div className="grid grid-cols-2 gap-3">
          <Button look="secondary" disabled={busy} onClick={() => setState('closed')}>
            {t('ui.cancel')}
          </Button>
          <Button type="submit" disabled={busy}>
            {t('security.change')}
          </Button>
        </div>
      </form>
    </Section>
  );
}
