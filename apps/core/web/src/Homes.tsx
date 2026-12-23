// SPDX-License-Identifier: AGPL-3.0-only
import type { Homes as HomesAnswer } from 'hestia-protocol';
import { asFailure, Button, Field, FormError } from 'hestia-ui';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { addHome, readHomes, removeHome } from './api.ts';

type Home = HomesAnswer['homes'][number];

/** The person's own computers that their apps can reach through Hestia. */
export function Homes({ onSignedOut }: { onSignedOut: () => Promise<unknown> }) {
  const { t } = useTranslation();
  const [homes, setHomes] = useState<readonly Home[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  /** The home the person is being asked about. */
  const [asked, setAsked] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  /** For the program at home. It is shown once. */
  const [code, setCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  /** False once it is known that this server has none. */
  const [offered, setOffered] = useState(true);
  const heading = useRef<HTMLHeadingElement>(null);

  const attempt = useCallback(
    async (work: () => Promise<void>) => {
      setBusy(true);
      setFailure(null);
      try {
        await work();
      } catch (error) {
        const failure = asFailure(error);
        if (failure.code === 'not_signed_in') await onSignedOut();
        if (failure.code === 'not_found') setOffered(false);
        setFailure(failure.message);
      }
      setBusy(false);
    },
    [onSignedOut],
  );
  const load = useCallback(() => attempt(async () => setHomes(await readHomes())), [attempt]);
  useEffect(() => void load(), [load]);

  const add = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name'));
    return attempt(async () => {
      setCode((await addHome(name)).code);
      setCopied(false);
      setAdding(false);
      setHomes(await readHomes());
      heading.current?.focus();
    });
  };
  const remove = (home: Home) =>
    attempt(async () => {
      await removeHome(home.id);
      setHomes((all) => all?.filter((other) => other !== home) ?? null);
      setAsked(null);
      setCode(null);
      heading.current?.focus();
    });

  if (!offered) return null;
  return (
    <section className="flex flex-col gap-3" aria-busy={busy}>
      <h2 ref={heading} tabIndex={-1} className="font-bold text-text outline-none">
        {t('homes.title')}
      </h2>
      <p>{t('homes.intro')}</p>
      {failure && <FormError>{failure}</FormError>}
      {failure && !homes && (
        <Button look="secondary" disabled={busy} onClick={load}>
          {t('ui.tryAgain')}
        </Button>
      )}
      {code && (
        <div className="flex flex-col gap-3 rounded-[10px] border-2 border-accent bg-surface px-3 py-3">
          <p>{t('homes.code')}</p>
          <code className="font-mono text-sm break-all text-text select-all">{code}</code>
          <div className="grid grid-cols-2 gap-3">
            <Button
              look="secondary"
              onClick={() =>
                attempt(async () => {
                  await navigator.clipboard.writeText(code);
                  setCopied(true);
                })
              }
            >
              {t(copied ? 'ui.copied' : 'ui.copy')}
            </Button>
            <Button look="secondary" disabled={busy} onClick={() => setCode(null)}>
              {t('ui.done')}
            </Button>
          </div>
        </div>
      )}
      {homes && homes.length > 0 && (
        <ul className="flex flex-col gap-3">
          {homes.map((home) => (
            <li
              key={home.id}
              className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface px-3 py-3"
            >
              <div className="flex flex-col gap-1">
                <bdi className="break-words text-text">{home.name}</bdi>
                <p className="text-sm">{t(`homes.${stateOf(home)}`)}</p>
              </div>
              {asked === home.id ? (
                <>
                  <p>{t('homes.removeMeans')}</p>
                  <div className="grid grid-cols-2 gap-3">
                    <Button look="secondary" disabled={busy} onClick={() => setAsked(null)}>
                      {t('ui.keep')}
                    </Button>
                    <Button autoFocus disabled={busy} onClick={() => remove(home)}>
                      {t('ui.remove')}
                    </Button>
                  </div>
                </>
              ) : (
                <Button
                  look="secondary"
                  disabled={busy}
                  aria-label={t('ui.removeOne', { name: home.name })}
                  onClick={() => setAsked(home.id)}
                >
                  {t('ui.removeAsk')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {homes && !adding && (
        <Button look="secondary" disabled={busy} onClick={() => setAdding(true)}>
          {t('homes.add')}
        </Button>
      )}
      {adding && (
        <form onSubmit={add} className="flex flex-col gap-3">
          <Field label={t('homes.name')} name="name" autoFocus required maxLength={60} />
          <div className="grid grid-cols-2 gap-3">
            <Button look="secondary" disabled={busy} onClick={() => setAdding(false)}>
              {t('ui.cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {t('homes.makeCode')}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

function stateOf({ enrolled, online }: Home) {
  if (!enrolled) return 'waiting';
  return online ? 'online' : 'offline';
}
