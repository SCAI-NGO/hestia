// SPDX-License-Identifier: AGPL-3.0-only
import type { Overview } from 'hestia-sidecar/src/wire.ts';
import { Address, Button, Field, FormError } from 'hestia-ui';
import { useTranslation } from 'react-i18next';
import { Confirm, cardClass, Section, useSend } from './parts.tsx';
import { post } from './request.ts';

/** The way to Hestia, through which the apps come in. */
export function Connection({ overview: { home, line } }: { overview: Overview }) {
  const { t } = useTranslation();
  if (!home) return <Connect />;
  return (
    <Section title={t('connection.title')}>
      <div className={cardClass}>
        <div className="flex flex-col gap-1">
          <Address>{home.server}</Address>
          <p className="flex items-baseline gap-2 text-sm" role="status">
            <span
              aria-hidden="true"
              className={`size-2 shrink-0 rounded-full ${line === 'online' ? 'bg-success' : 'bg-warning'}`}
            />
            {t(`connection.${line}`)}
          </p>
        </div>
        <Confirm
          label={t('connection.endAsk')}
          name={t('connection.endName')}
          question={t('connection.endMeans')}
          yes={t('connection.end')}
          onYes={() => post('/api/home/end')}
        />
      </div>
    </Section>
  );
}

function Connect() {
  const { t } = useTranslation();
  const { form, busy, errorAt, failure } = useSend((value) =>
    post('/api/home', { code: value('code') }),
  );
  return (
    <Section title={t('connection.connectTitle')}>
      <p>{t('connection.connectIntro')}</p>
      <form {...form} className="flex flex-col gap-3">
        <Field
          label={t('connection.code')}
          name="code"
          mono
          autoComplete="off"
          placeholder="hestia-home:…"
          error={errorAt('code')}
        />
        {failure && <FormError>{failure.message}</FormError>}
        <Button type="submit" disabled={busy}>
          {t(busy ? 'connection.connecting' : 'connection.connect')}
        </Button>
      </form>
    </Section>
  );
}
