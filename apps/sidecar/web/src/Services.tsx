// SPDX-License-Identifier: AGPL-3.0-only
import type { Finding, Overview, SaveService, Tested } from 'hestia-sidecar/src/wire.ts';
import { Address, Button, Field, FormError, listOf } from 'hestia-ui';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Confirm, cardClass, Section, Select, useSend, useWork } from './parts.tsx';
import { post } from './request.ts';

type Service = Overview['services'][number];

/** `at` is where they usually are. */
const kinds = {
  'llm::ollama': { name: 'Ollama', at: ':11434' },
  'llm::openai': { at: ':8000', says: 'services.openai', hint: 'services.openaiHint' },
  'mcp::http': { at: ':3000/mcp', says: 'services.mcp', hint: 'services.mcpHint' },
} as const;
type Kind = keyof typeof kinds;
const isKind = (id: string | undefined): id is Kind => id !== undefined && id in kinds;
const own = 'own';

/** What people know it by. */
function nameOfClass(id: string, t: TFunction): string {
  if (!isKind(id)) return id;
  const kind = kinds[id];
  return 'name' in kind ? kind.name : t(kind.says);
}

function hintOf(id: string, t: TFunction): string {
  const kind = isKind(id) ? kinds[id] : undefined;
  return kind && 'hint' in kind ? t(kind.hint) : '';
}

/** What apps can be let near. */
export function Services({
  overview: { services, servicesAreFixed, inContainer },
}: {
  overview: Overview;
}) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  return (
    <Section title={t('services.title')}>
      <p>{t(servicesAreFixed ? 'services.fixed' : 'services.intro')}</p>
      {services.length > 0 && (
        <ul className="flex flex-col gap-3">
          {services.map((service) => (
            <Entry
              key={service.id}
              service={service}
              fixed={servicesAreFixed}
              inContainer={inContainer}
            />
          ))}
        </ul>
      )}
      {!servicesAreFixed &&
        (adding ? (
          <ServiceForm inContainer={inContainer} onDone={() => setAdding(false)} />
        ) : (
          <Button look="secondary" onClick={() => setAdding(true)}>
            {t('services.add')}
          </Button>
        ))}
    </Section>
  );
}

/** What a test found, in words. */
const foundOf = (finding: Finding, t: TFunction): string =>
  finding.found === 'openai'
    ? t('tested.openai', { count: finding.count })
    : // The rest is filled with what comes along, by the same names.
      t(`tested.${finding.found}` as 'tested.answers', { ...finding });

function Entry({
  service,
  fixed,
  inContainer,
}: {
  service: Service;
  fixed: boolean;
  inContainer: boolean;
}) {
  const { t } = useTranslation();
  const [changing, setChanging] = useState(false);
  const [tested, setTested] = useState<Tested | null>(null);
  const { busy, failure, work } = useWork();
  if (changing) {
    return (
      <li>
        <ServiceForm
          service={service}
          inContainer={inContainer}
          onDone={() => {
            setChanging(false);
            setTested(null);
          }}
        />
      </li>
    );
  }
  const kindNames = listOf(service.classes.map((id) => nameOfClass(id, t))) || t('services.noKind');
  return (
    <li className={cardClass}>
      <div className="flex flex-col gap-1">
        <bdi className="break-words text-text">{service.name}</bdi>
        <Address>{service.address}</Address>
        <p className="text-sm break-words">
          {service.header
            ? t('services.withKey', { kinds: kindNames, header: service.header })
            : kindNames}
        </p>
      </div>
      {tested && (
        <p role="status" className={tested.works ? 'text-success' : 'text-warning'}>
          {tested.findings.map((finding) => foundOf(finding, t)).join(' ')}
        </p>
      )}
      {failure && <FormError>{failure}</FormError>}
      <div className="grid grid-cols-3 gap-3">
        <Button
          look="secondary"
          disabled={busy}
          aria-label={t('services.testOne', { name: service.name })}
          onClick={() =>
            work(async () => {
              setTested(null);
              const answer = await post('/api/services/test', { id: service.id });
              setTested((await answer.json()) as Tested);
            })
          }
        >
          {t(busy ? 'services.testing' : 'services.test')}
        </Button>
        {!fixed && (
          <>
            <Button
              look="secondary"
              aria-label={t('services.changeOne', { name: service.name })}
              onClick={() => setChanging(true)}
            >
              {t('services.change')}
            </Button>
            <Confirm
              label={t('ui.removeAsk')}
              name={t('ui.removeOne', { name: service.name })}
              question={t('services.removeMeans')}
              yes={t('ui.remove')}
              onYes={() => post('/api/services/end', { id: service.id })}
            />
          </>
        )}
      </div>
    </li>
  );
}

function ServiceForm({
  service,
  inContainer,
  onDone,
}: {
  service?: Service;
  inContainer: boolean;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const only = service?.classes.length === 1 ? service.classes[0] : undefined;
  const [kind, setKind] = useState<Kind | typeof own>(
    service ? (isKind(only) ? only : own) : 'llm::ollama',
  );
  const [hasKey, setHasKey] = useState(service?.header !== undefined);
  const { form, busy, errorAt, failure } = useSend(async (value) => {
    const key = value('key');
    const sent: SaveService = {
      ...(service && { id: service.id }),
      name: value('name'),
      address: value('address'),
      classes:
        kind === own
          ? value('class')
              .split(/[\s,]+/)
              .filter(Boolean)
          : [kind],
      ...(hasKey && { header: { name: value('header').trim(), ...(key && { value: key }) } }),
    };
    await post('/api/services', sent);
  }, onDone);
  const usual = `http://${inContainer ? 'host.docker.internal' : 'localhost'}${kind === own ? ':8080' : kinds[kind].at}`;
  return (
    <form {...form} className={cardClass}>
      <Select
        label={t('services.kind')}
        name="kind"
        value={kind}
        onChange={(e) => setKind(isKind(e.target.value) ? e.target.value : own)}
      >
        {Object.keys(kinds).map((id) => (
          <option key={id} value={id}>
            {nameOfClass(id, t)}
          </option>
        ))}
        <option value={own}>{t('services.other')}</option>
      </Select>
      {kind === own && (
        <Field
          label={t('services.class')}
          name="class"
          mono
          required={false}
          defaultValue={service?.classes.join(', ')}
          placeholder="x::weather"
          hint={t('services.classHint')}
          error={errorAt('class')}
        />
      )}
      <Field
        label={t('services.name')}
        name="name"
        defaultValue={service?.name}
        maxLength={60}
        autoCapitalize="sentences"
        autoComplete="off"
        error={errorAt('name')}
      />
      <Field
        label={t('services.address')}
        name="address"
        mono
        inputMode="url"
        autoComplete="off"
        defaultValue={service?.address}
        placeholder={usual}
        hint={[hintOf(kind, t), inContainer && t('services.addressHint')].filter(Boolean).join(' ')}
        error={errorAt('address')}
      />
      {hasKey ? (
        <>
          <Field
            label={t('services.header')}
            name="header"
            mono
            defaultValue={service?.header ?? 'Authorization'}
          />
          <Field
            label={t('services.key')}
            name="key"
            type="password"
            autoComplete="off"
            required={!service?.header}
            placeholder={service?.header ? t('services.keyUnchanged') : 'Bearer …'}
            hint={t('services.keyHint')}
            error={errorAt('key')}
          />
          <Button look="secondary" onClick={() => setHasKey(false)}>
            {t('services.withoutKey')}
          </Button>
        </>
      ) : (
        <Button look="secondary" onClick={() => setHasKey(true)}>
          {t('services.needsKey')}
        </Button>
      )}
      {failure && <FormError>{failure.message}</FormError>}
      <div className="grid grid-cols-2 gap-3">
        <Button look="secondary" disabled={busy} onClick={onDone}>
          {t('ui.cancel')}
        </Button>
        <Button type="submit" disabled={busy}>
          {t('ui.save')}
        </Button>
      </div>
    </form>
  );
}
