// SPDX-License-Identifier: AGPL-3.0-only
import { anyTarget } from 'hestia-protocol';
import type { NewLinkCode, Overview } from 'hestia-sidecar/src/wire.ts';
import { Button, Field, FormError, labelClass, TargetList, useSettled } from 'hestia-ui';
import encodeQR from 'qr';
import { useEffect, useRef, useState } from 'react';
import { Choice, Confirm, cardClass, Section, useSend, useWork } from './parts.tsx';
import { post } from './request.ts';

type App = Overview['links'][number];
type Service = Overview['services'][number];

/** Who may come in, and to what. */
export function Apps({ overview: { home, links, services } }: { overview: Overview }) {
  const [linking, setLinking] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  // By what is shown, since the page asks again every few seconds. Of all apps: a question of one moves the buttons of
  // the next.
  const settled = useSettled(JSON.stringify(links.map(({ any, targets }) => [any, targets])));
  const missing = home ? null : 'Connect with Hestia first.';
  return (
    <Section title="Apps">
      {links.length === 0 && !missing && <p>No app can reach this computer.</p>}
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
            Link an app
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
          {names.length > 0 ? `May use ${names.join(', ')}` : 'May use no service'}
        </p>
        <p className="text-sm">{usageOf(app)}</p>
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
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              Save
            </Button>
          </div>
        </form>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <Button
            look="secondary"
            aria-label={`Change what ${app.name} may use`}
            onClick={() => setChanging(true)}
          >
            Change
          </Button>
          <Confirm
            label="Remove…"
            name={`Remove ${app.name}`}
            question="This app can no longer reach your services, on any of your devices. To let it in again you need a new code."
            yes="Remove"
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
          Calls to the internet{waits && ': the app asks for an address'}
        </summary>
        <div className="flex flex-col gap-3">
          <p>
            Many services on the internet refuse calls from an app in the browser. This computer
            makes them instead, to the addresses you allow. Hestia cannot read them.
          </p>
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
  const { form, busy, errorAt, failure } = useSend(async (value) => {
    const chosen = new FormData(form.ref.current ?? undefined).getAll('service');
    const answer = await post('/api/links', { name: value('name'), services: chosen });
    return ((await answer.json()) as NewLinkCode).code;
  }, onDone);
  return (
    <form {...form} className={cardClass}>
      <Field
        label="Name of the app"
        name="name"
        maxLength={60}
        autoFocus
        autoCapitalize="sentences"
        autoComplete="off"
        error={errorAt('name')}
      />
      <Choices services={services} chosen={services.length === 1 ? [services[0]?.id ?? ''] : []} />
      <p>
        The app can do everything these services offer, also change and delete. It may also ask to
        call addresses on the internet through this computer. Link only apps you trust.
      </p>
      {failure && <FormError>{failure.message}</FormError>}
      <div className="grid grid-cols-2 gap-3">
        <Button look="secondary" disabled={busy} onClick={() => onDone()}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          Make a code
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
  if (services.length === 0) return <p>There is no service yet. You can choose later.</p>;
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className={`${labelClass} mb-1.5 text-muted`}>It may use</legend>
      {services.map(({ id, name }) => (
        <Choice key={id} name="service" value={id} defaultChecked={chosen.includes(id)}>
          {name}
        </Choice>
      ))}
    </fieldset>
  );
}

function Code({ code, onDone }: { code: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const { failure, work } = useWork();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="flex flex-col gap-3 rounded-[10px] border-2 border-accent bg-surface px-3 py-3">
      <h3 ref={heading} tabIndex={-1} className="font-medium text-text outline-none">
        Scan this with the app
      </h3>
      <QrCode text={code} />
      <p>
        Or paste it there. Whoever has this code can use these services as this app. You won't see
        it again.
      </p>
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
          {copied ? 'Copied' : 'Copy'}
        </Button>
        <Button look="secondary" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

/** Black on white in dark mode too, since not every camera reads it the other way round. */
function QrCode({ text }: { text: string }) {
  const rows = encodeQR(text, 'raw', { border: 4 });
  const dots = rows.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')));
  return (
    <svg
      viewBox={`0 0 ${rows.length} ${rows.length}`}
      role="img"
      aria-label="QR code of the text below"
      shapeRendering="crispEdges"
      className="w-full max-w-72 self-center rounded-[10px] bg-white"
    >
      <path d={dots.join('')} fill="#000" />
    </svg>
  );
}

const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];

function usageOf({ usage }: App): string {
  if (!usage) return 'Not used since this program started';
  if (usage.connections > 0) return `In use now, ${amountOf(usage.bytes)} so far`;
  const last = new Date(usage.last).toLocaleString('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  return `Last used ${last}, ${amountOf(usage.bytes)} since this program started`;
}

function amountOf(bytes: number): string {
  const step = Math.min(units.length - 1, Math.floor(Math.log10(Math.max(bytes, 1)) / 3));
  const amount = bytes / 1000 ** step;
  return `${amount.toFixed(step > 0 && amount < 10 ? 1 : 0)} ${units[step]}`;
}
