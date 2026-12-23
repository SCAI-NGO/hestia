// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Address, Button } from './components.tsx';

interface TargetsProps {
  /** Whose addresses they are, for screen readers. */
  of: string;
  targets: readonly { origin: string; approved: boolean }[];
  /** Every public address is allowed. */
  any: boolean;
  /** `*` for every address, as in the protocol. */
  everyAddress: string;
  busy: boolean;
  /** From `useSettled`. Before that, nothing is allowed. */
  settled: boolean;
  onApprove: (origin: string) => void;
  onEnd: (origin: string) => void;
}

/** Which addresses on the internet an app may call, and which it asks for. */
export function TargetList({ of, targets, any, everyAddress, ...rest }: TargetsProps) {
  const { t } = useTranslation();
  const { busy, settled, onApprove, onEnd } = rest;
  /** The person is about to allow everything. */
  const [asked, setAsked] = useState(false);
  return (
    <>
      {targets.length > 0 && (
        <ul className="flex flex-col gap-3">
          {targets.map(({ origin, approved }) => (
            <li key={origin} className="flex flex-col gap-2 border-t border-line pt-3">
              <Address>{origin}</Address>
              <p className="text-sm">{t(approved ? 'ui.targets.allowed' : 'ui.targets.asks')}</p>
              {approved ? (
                <Button
                  look="secondary"
                  disabled={busy}
                  aria-label={t('ui.removeOne', { name: origin })}
                  onClick={() => onEnd(origin)}
                >
                  {t('ui.remove')}
                </Button>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <Button
                    look="secondary"
                    disabled={busy}
                    aria-label={t('ui.targets.refuseOne', { address: origin })}
                    onClick={() => onEnd(origin)}
                  >
                    {t('ui.targets.refuse')}
                  </Button>
                  <Button
                    disabled={busy}
                    aria-disabled={!settled}
                    aria-label={t('ui.targets.allowOne', { address: origin })}
                    onClick={() => settled && onApprove(origin)}
                  >
                    {t('ui.targets.allow')}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {any ? (
        <Button
          look="secondary"
          disabled={busy}
          aria-label={t('ui.targets.askEachFor', { app: of })}
          onClick={() => onEnd(everyAddress)}
        >
          {t('ui.targets.askEach')}
        </Button>
      ) : asked ? (
        <>
          <p>{t('ui.targets.anyMeans')}</p>
          <div className="grid grid-cols-2 gap-3">
            <Button look="secondary" disabled={busy} autoFocus onClick={() => setAsked(false)}>
              {t('ui.cancel')}
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                setAsked(false);
                onApprove(everyAddress);
              }}
            >
              {t('ui.targets.allowAll')}
            </Button>
          </div>
        </>
      ) : (
        <Button
          look="secondary"
          disabled={busy}
          aria-label={t('ui.targets.anyFor', { app: of })}
          onClick={() => setAsked(true)}
        >
          {t('ui.targets.any')}
        </Button>
      )}
    </>
  );
}
