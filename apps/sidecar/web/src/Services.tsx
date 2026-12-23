// SPDX-License-Identifier: AGPL-3.0-only
import type { Overview, SaveService, Tested } from 'hestia-sidecar/src/wire.ts';
import { Address, Button, Field, FormError } from 'hestia-ui';
import { useState } from 'react';
import { Confirm, cardClass, Section, Select, useSend, useWork } from './parts.tsx';
import { post } from './request.ts';

type Service = Overview['services'][number];

/** What people know them by. `at` is where they usually are. */
const kinds: Record<string, { name: string; at: string; hint?: string }> = {
  'llm::ollama': { name: 'Ollama', at: ':11434' },
  'llm::openai': {
    name: 'OpenAI-compatible, such as vLLM',
    at: ':8000',
    hint: 'Without the /v1 at its end.',
  },
  'mcp::http': {
    name: 'MCP server',
    at: ':3000/mcp',
    hint: 'The whole address, as an MCP client would get it.',
  },
};
const own = 'own';
const nameOfClass = (id: string) => kinds[id]?.name ?? id;

/** What apps can be let near. */
export function Services({
  overview: { services, servicesAreFixed, inContainer },
}: {
  overview: Overview;
}) {
  const [adding, setAdding] = useState(false);
  return (
    <Section title="Services">
      <p>
        {servicesAreFixed
          ? 'They come from the configuration file. Change them there and start the program again.'
          : 'What runs at your home and may be offered to your apps.'}
      </p>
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
            Add a service
          </Button>
        ))}
    </Section>
  );
}

function Entry({
  service,
  fixed,
  inContainer,
}: {
  service: Service;
  fixed: boolean;
  inContainer: boolean;
}) {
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
  return (
    <li className={cardClass}>
      <div className="flex flex-col gap-1">
        <bdi className="break-words text-text">{service.name}</bdi>
        <Address>{service.address}</Address>
        <p className="text-sm break-words">
          {service.classes.map(nameOfClass).join(', ') || 'No kind given'}
          {service.header && `, with a key in ${service.header}`}
        </p>
      </div>
      {tested && (
        <p role="status" className={tested.works ? 'text-success' : 'text-warning'}>
          {tested.says}
        </p>
      )}
      {failure && <FormError>{failure}</FormError>}
      <div className="grid grid-cols-3 gap-3">
        <Button
          look="secondary"
          disabled={busy}
          aria-label={`Test ${service.name}`}
          onClick={() =>
            work(async () => {
              setTested(null);
              const answer = await post('/api/services/test', { id: service.id });
              setTested((await answer.json()) as Tested);
            })
          }
        >
          {busy ? 'Testing…' : 'Test'}
        </Button>
        {!fixed && (
          <>
            <Button
              look="secondary"
              aria-label={`Change ${service.name}`}
              onClick={() => setChanging(true)}
            >
              Change
            </Button>
            <Confirm
              label="Remove…"
              name={`Remove ${service.name}`}
              question="Your apps can no longer use it. The service itself is not touched."
              yes="Remove"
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
  const known = service?.classes.length === 1 ? kinds[service.classes[0] ?? ''] : undefined;
  const [kind, setKind] = useState(
    service ? (known ? (service.classes[0] ?? own) : own) : 'llm::ollama',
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
  const usual = `http://${inContainer ? 'host.docker.internal' : 'localhost'}${kinds[kind]?.at ?? ':8080'}`;
  return (
    <form {...form} className={cardClass}>
      <Select label="Kind" name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>
        {Object.entries(kinds).map(([id, { name }]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
        <option value={own}>Something else</option>
      </Select>
      {kind === own && (
        <Field
          label="What apps know it as"
          name="class"
          mono
          required={false}
          defaultValue={service?.classes.join(', ')}
          placeholder="x::weather"
          hint="Apps look for it by this. See what your app asks for."
          error={errorAt('class')}
        />
      )}
      <Field
        label="Name"
        name="name"
        defaultValue={service?.name}
        maxLength={60}
        autoCapitalize="sentences"
        autoComplete="off"
        error={errorAt('name')}
      />
      <Field
        label="Address"
        name="address"
        mono
        inputMode="url"
        autoComplete="off"
        defaultValue={service?.address}
        placeholder={usual}
        hint={[
          kinds[kind]?.hint,
          inContainer && 'A service on this computer is at host.docker.internal, not at localhost.',
        ]
          .filter(Boolean)
          .join(' ')}
        error={errorAt('address')}
      />
      {hasKey ? (
        <>
          <Field
            label="Header for the key"
            name="header"
            mono
            defaultValue={service?.header ?? 'Authorization'}
          />
          <Field
            label="Key"
            name="key"
            type="password"
            autoComplete="off"
            required={!service?.header}
            placeholder={service?.header ? 'Unchanged' : 'Bearer …'}
            hint="Sent as it stands here. Your apps never see it."
            error={errorAt('key')}
          />
          <Button look="secondary" onClick={() => setHasKey(false)}>
            Without a key
          </Button>
        </>
      ) : (
        <Button look="secondary" onClick={() => setHasKey(true)}>
          The service needs a key
        </Button>
      )}
      {failure && <FormError>{failure.message}</FormError>}
      <div className="grid grid-cols-2 gap-3">
        <Button look="secondary" disabled={busy} onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          Save
        </Button>
      </div>
    </form>
  );
}
