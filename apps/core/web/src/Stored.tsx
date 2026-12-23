// SPDX-License-Identifier: AGPL-3.0-only
import type { Storage } from 'hestia-protocol';
import { Address, amountOf, asFailure, Button, FormError } from 'hestia-ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { deleteStored, readStorage } from './api.ts';
import { Confirmed, cardClass, stored } from './Confirmed.tsx';

type Stored = Storage['apps'][number];

/**
 * How much each app has stored, with a way to delete it. `onDeleted` is called afterwards, since the app is no longer
 * connected either. Someone who was removed can only look.
 */
export function Stored({
  mayDelete,
  onSignedOut,
  onDeleted,
}: {
  mayDelete: boolean;
  onSignedOut: () => Promise<unknown>;
  onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const [all, setAll] = useState<Storage | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  /** The domain the person is being asked about. */
  const [asked, setAsked] = useState<string | null>(null);
  const [done, setDone] = useState('');
  const status = useRef<HTMLParagraphElement>(null);

  const load = useCallback(async () => {
    setFailure(null);
    try {
      setAll(await readStorage());
    } catch (error) {
      const failure = asFailure(error);
      if (failure.code === 'not_signed_in') await onSignedOut();
      // An older server knows nothing of this.
      if (failure.code !== 'not_found') setFailure(failure.message);
    }
  }, [onSignedOut]);
  useEffect(() => void load(), [load]);

  if (!all && !failure) return null;
  const bytes = all?.apps.reduce((sum, app) => sum + app.bytes, 0) ?? 0;
  const limit = all?.limit ?? null;
  const share = limit === null ? 0 : bytes / limit;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-bold text-text">{t('stored.title')}</h2>
      {failure && (
        <>
          <FormError>{failure}</FormError>
          <Button look="secondary" onClick={load}>
            {t('ui.tryAgain')}
          </Button>
        </>
      )}
      <p
        ref={status}
        role="status"
        tabIndex={-1}
        className={done ? 'text-text outline-none' : 'sr-only'}
      >
        {done}
      </p>
      {all && <p>{t('stored.sum', { amount: stored(bytes, limit, t) })}</p>}
      {share >= 0.95 ? (
        <FormError>{t(share >= 1 ? 'stored.full' : 'stored.nearlyFull')}</FormError>
      ) : (
        share >= 0.8 && <p className="text-text">{t('stored.filling')}</p>
      )}
      {all && all.apps.length > 0 && (
        <ul className="flex flex-col gap-3">
          {all.apps.map((app) => (
            <li key={app.domain} className={cardClass}>
              <div className="flex flex-col gap-1">
                {app.names.length > 0 && (
                  <bdi className="break-words text-text">{app.names.join(', ')}</bdi>
                )}
                <Address>{app.domain}</Address>
                <p className="text-sm">{amountOf(app.bytes)}</p>
              </div>
              {asked === app.domain ? (
                <DeleteForm
                  app={app}
                  onCancel={() => setAsked(null)}
                  onDone={async () => {
                    setAsked(null);
                    setDone(t('stored.deleted', { domain: app.domain }));
                    onDeleted();
                    await load();
                    status.current?.focus();
                  }}
                />
              ) : (
                mayDelete && (
                  <Button
                    look="secondary"
                    aria-label={t('stored.deleteOne', { domain: app.domain })}
                    onClick={() => setAsked(app.domain)}
                  >
                    {t('stored.deleteAsk')}
                  </Button>
                )
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DeleteForm({
  app: { domain },
  onCancel,
  onDone,
}: {
  app: Stored;
  onCancel: () => void;
  onDone: () => Promise<void>;
}) {
  const { t } = useTranslation();
  return (
    <Confirmed
      submit={t('stored.delete')}
      onCancel={onCancel}
      autoFocus
      send={async (askProof) => {
        await deleteStored({ proof: await askProof(), domain });
        await onDone();
      }}
    >
      <FormError>{t('stored.deleteMeans')}</FormError>
      <p className="text-sm">{t('stored.deleteDevices')}</p>
    </Confirmed>
  );
}
