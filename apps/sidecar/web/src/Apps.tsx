// SPDX-License-Identifier: AGPL-3.0-only
import { anyTarget } from 'hestia-protocol';
import type { NewLinkCode, Overview } from 'hestia-sidecar/src/wire.ts';
import {
  amountOf,
  Button,
  Field,
  FormError,
  labelClass,
  listOf,
  QrCode,
  TargetList,
  timeOf,
  useSettled,
} from 'hestia-ui';
import type { TFunction } from 'i18next';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Choice, Confirm, cardClass, Section, useSend, useWork } from './parts.tsx';
import { post } from './request.ts';

type App = Overview['links'][number];
type Service = Overview['services'][number];

/** Who may come in, and to what. */
export function Apps({ overview: { home, links, services } }: { overview: Overview }) {
  const { t } = useTranslation();
  const [linking, setLinking] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  // By what is shown, since the page asks again every few seconds. Of all apps: a question of one moves the buttons of
  // the next.
  const settled = useSettled(JSON.stringify(links.map(({ any, targets }) => [any, targets])));
  const missing = home ? null : t('apps.connectFirst');
  return (
    <Section title={t('apps.title')}>
      {links.length === 0 && !missing && <p>{t('apps.none')}</p>}
      {missing && <p>{missing}</p>}
      {code && <Code code={code} onDone={() => setCode(null)} />}
      {links.length > 0 && (
        <ul className="flex flex-col gap-3">
          {links.map((app) => (
            <Entry key={app.id} app={app} services={services} settled={settled} />
          ))}
        </ul>
      )}
      {!missing &&
        (linking ? (
          <LinkForm
            services={services}
            onDone={(code) => {
              setLinking(false);
              if (code) setCode(code);
            }}
          />
        ) : (
          <Button look="secondary" onClick={() => setLinking(true)}>
            {t('apps.link')}
          </Button>
        ))}
    </Section>
  );
}

function Entry({
  app,
  services,
  settled,
}: {
  app: App;
  services: readonly Service[];
  settled: boolean;
}) {
  const { t } = useTranslation();
  const [changing, setChanging] = useState(false);
  const { busy, failure, work } = useWork();
  const waits = app.targets.some(({ approved }) => !approved);
  // Opens by itself for a question, and stays as the person leaves it.
  const [open, setOpen] = useState(waits || app.any);
  useEffect(() => {
    if (waits) setOpen(true);
  }, [waits]);
  const summary = useRef<HTMLElement>(null);
  const decide = async (what: 'approve' | 'end', origin: string) => {
    // The button that had the focus is gone.
    if (await work(() => post(`/api/links/targets/${what}`, { id: app.id, origin }))) {
      summary.current?.focus();
    }
  };
  const names = services.filter(({ id }) => app.services.includes(id)).map(({ name }) => name);
  return (
    <li className={cardClass}>
      <div className="flex flex-col gap-1">
        <bdi className="break-words text-text">{app.name}</bdi>
        <p className="text-sm break-words">
          {names.length > 0 ? t('apps.mayUse', { names: listOf(names) }) : t('apps.mayUseNone')}
        </p>
        <p className="text-sm">{usageOf(app, t)}</p>
      </div>
      {failure && <FormError>{failure}</FormError>}
      {changing ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const chosen = new FormData(event.currentTarget).getAll('service');
            return work(async () => {
              await post('/api/links/services', { id: app.id, services: chosen });
              setChanging(false);
            });
          }}
        >
          <Choices services={services} chosen={app.services} />
          <div className="grid grid-cols-2 gap-3">
            <Button look="secondary" disabled={busy} onClick={() => setChanging(false)}>
              {t('ui.cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {t('ui.save')}
            </Button>
          </div>
        </form>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <Button
            look="secondary"
            aria-label={t('apps.changeOne', { name: app.name })}
            onClick={() => setChanging(true)}
          >
            {t('services.change')}
          </Button>
          <Confirm
            label={t('ui.removeAsk')}
            name={t('ui.removeOne', { name: app.name })}
            question={t('apps.removeMeans')}
            yes={t('ui.remove')}
            onYes={() => post('/api/links/end', { id: app.id })}
          />
        </div>
      )}
      <details
        open={open}
        onToggle={(event) => setOpen(event.currentTarget.open)}
        className="border-t border-line pt-1"
      >
        <summary ref={summary} className="min-h-11 cursor-pointer py-2 text-text">
          {t(waits ? 'apps.callsWaiting' : 'apps.calls')}
        </summary>
        <div className="flex flex-col gap-3">
          <p>{t('apps.callsIntro')}</p>
          <TargetList
            of={app.name}
            targets={app.targets}
            any={app.any}
            everyAddress={anyTarget}
            busy={busy}
            settled={settled}
            onApprove={(origin) => decide('approve', origin)}
            onEnd={(origin) => decide('end', origin)}
          />
        </div>
      </details>
    </li>
  );
}

function LinkForm({
  services,
  onDone,
}: {
  services: readonly Service[];
  onDone: (code?: string) => void;
}) {
  const { t } = useTranslation();
  const { form, busy, errorAt, failure } = useSend(async (value) => {
    const chosen = new FormData(form.ref.current ?? undefined).getAll('service');
    const answer = await post('/api/links', { name: value('name'), services: chosen });
    return ((await answer.json()) as NewLinkCode).code;
  }, onDone);
  return (
    <form {...form} className={cardClass}>
      <Field
        label={t('apps.name')}
        name="name"
        maxLength={60}
        autoFocus
        autoCapitalize="sentences"
        autoComplete="off"
        error={errorAt('name')}
      />
      <Choices services={services} chosen={services.length === 1 ? [services[0]?.id ?? ''] : []} />
      <p>{t('apps.linkMeans')}</p>
      {failure && <FormError>{failure.message}</FormError>}
      <div className="grid grid-cols-2 gap-3">
        <Button look="secondary" disabled={busy} onClick={() => onDone()}>
          {t('ui.cancel')}
        </Button>
        <Button type="submit" disabled={busy}>
          {t('apps.makeCode')}
        </Button>
      </div>
    </form>
  );
}

function Choices({
  services,
  chosen,
}: {
  services: readonly Service[];
  chosen: readonly string[];
}) {
  const { t } = useTranslation();
  if (services.length === 0) return <p>{t('apps.noServices')}</p>;
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className={`${labelClass} mb-1.5 text-muted`}>{t('apps.choose')}</legend>
      {services.map(({ id, name }) => (
        <Choice key={id} name="service" value={id} defaultChecked={chosen.includes(id)}>
          {name}
        </Choice>
      ))}
    </fieldset>
  );
}

function Code({ code, onDone }: { code: string; onDone: () => void }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const { failure, work } = useWork();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="flex flex-col gap-3 rounded-[10px] border-2 border-accent bg-surface px-3 py-3">
      <h3 ref={heading} tabIndex={-1} className="font-medium text-text outline-none">
        {t('apps.codeTitle')}
      </h3>
      <QrCode text={code} />
      <p>{t('apps.codeMeans')}</p>
      <code className="font-mono text-sm break-all text-text select-all">{code}</code>
      {failure && <FormError>{failure}</FormError>}
      <div className="grid grid-cols-2 gap-3">
        <Button
          look="secondary"
          onClick={() =>
            work(async () => {
              await navigator.clipboard.writeText(code);
              setCopied(true);
            })
          }
        >
          {t(copied ? 'ui.copied' : 'ui.copy')}
        </Button>
        <Button look="secondary" onClick={onDone}>
          {t('ui.done')}
        </Button>
      </div>
    </div>
  );
}

function usageOf({ usage }: App, t: TFunction): string {
  if (!usage) return t('apps.notUsed');
  const amount = amountOf(usage.bytes);
  if (usage.connections > 0) return t('apps.inUse', { amount });
  return t('apps.lastUsed', { time: timeOf(usage.last / 1000), amount });
}
