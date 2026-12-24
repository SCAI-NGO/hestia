// SPDX-License-Identifier: AGPL-3.0-only
import { anyTarget, type TargetRef, type Targets as TargetsAnswer } from 'hestia-protocol';
import {
  Address,
  asFailure,
  Button,
  Filled,
  FormError,
  listOf,
  type SecurityNote,
  SecurityNotes,
  TargetList,
  useSettled,
} from 'hestia-ui';
import type { TFunction } from 'i18next';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { approveTarget, endTarget, readTargets } from './api.ts';

function notesOn({ apps, hasHome }: TargetsAnswer, t: TFunction): SecurityNote[] {
  const open = apps.filter(({ any }) => any).map(({ domain }) => domain);
  const isUsed = apps.some(({ any, targets }) => any || targets.some(({ approved }) => approved));
  return [
    ...(open.length > 0
      ? [
          {
            id: 'any',
            degree: 'red' as const,
            what: t('targets.any.what', { domains: listOf(open) }),
            why: t('targets.any.why'),
            steps: [t('targets.any.step1'), t('targets.any.step2')],
          },
        ]
      : []),
    ...(hasHome && isUsed
      ? [
          {
            id: 'home',
            degree: 'amber' as const,
            what: t('targets.home.what'),
            why: t('targets.home.why'),
            steps: [t('targets.home.step1'), t('targets.home.step2')],
          },
        ]
      : []),
  ];
}

/** Which addresses the person's apps may call through this server. */
export function Targets({ onSignedOut }: { onSignedOut: () => Promise<unknown> }) {
  const { t } = useTranslation();
  const [answer, setAnswer] = useState<TargetsAnswer | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const settled = useSettled(answer);

  const attempt = useCallback(
    async (work: () => Promise<unknown>) => {
      setBusy(true);
      setFailure(null);
      try {
        await work();
        setAnswer(await readTargets());
        return true;
      } catch (error) {
        const failure = asFailure(error);
        if (failure.code === 'not_signed_in') await onSignedOut();
        // A server without the proxy.
        if (failure.code !== 'not_found') setFailure(failure.message);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [onSignedOut],
  );
  useEffect(() => void attempt(async () => {}), [attempt]);

  const change = async (send: (target: TargetRef) => Promise<void>, target: TargetRef) => {
    // The button that had the focus is gone.
    if (await attempt(() => send(target))) heading.current?.focus();
  };

  if (!answer?.apps.length && !failure) return null;
  const notes = answer ? notesOn(answer, t) : [];
  return (
    <section className="flex flex-col gap-3" aria-busy={busy}>
      <h2 ref={heading} tabIndex={-1} className="font-bold text-text outline-none">
        {t('targets.title')}
      </h2>
      <p>{t('targets.intro')}</p>
      {failure && <FormError>{failure}</FormError>}
      {failure && !answer && (
        <Button look="secondary" disabled={busy} onClick={() => attempt(async () => {})}>
          {t('ui.tryAgain')}
        </Button>
      )}
      {notes.length > 0 && <SecurityNotes notes={notes} />}
      {answer?.apps.map((app) => (
        <div
          key={app.domain}
          className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface px-3 py-3"
        >
          <p className="text-sm">
            {app.origins.length > 0 ? (
              app.origins.map((origin) => (
                <span key={origin} className="block">
                  <Address>{origin}</Address>
                </span>
              ))
            ) : (
              <span className="block">{t('targets.unused')}</span>
            )}
            <Filled
              text={t('targets.domain')}
              parts={{ domain: <Address>{app.domain}</Address> }}
            />
          </p>
          <TargetList
            of={app.domain}
            targets={app.targets}
            any={app.any}
            everyAddress={anyTarget}
            busy={busy}
            settled={settled}
            onApprove={(origin) => change(approveTarget, { domain: app.domain, origin })}
            onEnd={(origin) => change(endTarget, { domain: app.domain, origin })}
          />
        </div>
      ))}
    </section>
  );
}
