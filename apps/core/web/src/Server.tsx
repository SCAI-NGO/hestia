// SPDX-License-Identifier: AGPL-3.0-only
import type { ServerState } from 'hestia-protocol';
import { amountOf, dayOf, FormError } from 'hestia-ui';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { readServer } from './api.ts';
import { Section } from './Confirmed.tsx';

const week = 7 * 24 * 60 * 60;

/** How the server is doing, for its admins. It is no reason to disturb anybody if that cannot be found out. */
export function Server() {
  const { t } = useTranslation();
  const [state, setState] = useState<ServerState | null>(null);
  useEffect(() => void readServer().then(setState, () => {}), []);
  if (!state) return null;
  const { version, freeBytes, reserveBytes, lastBackup } = state;
  const isOld = lastBackup !== null && Date.now() / 1000 - lastBackup > week;
  return (
    <Section title={t('server.title')}>
      <p>{t('server.version', { version })}</p>
      <p>{t('server.free', { amount: amountOf(freeBytes) })}</p>
      {freeBytes < reserveBytes ? (
        <FormError>{t('server.full')}</FormError>
      ) : (
        freeBytes < 4 * reserveBytes && <p className="text-text">{t('server.filling')}</p>
      )}
      <p>
        {lastBackup === null
          ? t('server.noBackup')
          : t('server.lastBackup', { day: dayOf(lastBackup) })}
      </p>
      {(lastBackup === null || isOld) && <p className="text-text">{t('server.backUp')}</p>}
    </Section>
  );
}
