// SPDX-License-Identifier: Apache-2.0
import type { Hestia } from 'hestia-client';
import { useEffect, useState } from 'react';
import { Field, Panel, useTask } from '../components.tsx';
import {
  askInternet,
  askService,
  type Elsewhere as Found,
  findOut,
  linkHome,
} from '../sdk/elsewhere.ts';
import source from '../sdk/elsewhere.ts?raw';

export function Elsewhere({ hestia }: { hestia: Hestia }) {
  const task = useTask();
  const [found, setFound] = useState<Found | null>(null);
  const [code, setCode] = useState('');
  const [path, setPath] = useState('/api/tags');
  const [address, setAddress] = useState('');
  const [routeId, setRouteId] = useState('');
  const [answer, setAnswer] = useState<{ from: string; text: string } | null>(null);

  // Nothing is picked beforehand: whoever makes the call may read it, so the person says who.
  const route = found?.routes.find(({ id }) => id === routeId);

  const reload = async () => setFound(await findOut(hestia));
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as soon as the vault is open
  useEffect(() => void task.run(async () => reload().then(() => undefined)), []);
  const show = (from: string, asking: () => Promise<string>) =>
    task.run(async () => {
      setAnswer(null);
      setAnswer({ from, text: await asking() });
      return undefined;
    });

  return (
    <Panel
      title="Home and internet"
      intro="Use services on your own computer, such as Ollama, and addresses on the internet that refuse calls from a page."
      sources={{ 'src/sdk/elsewhere.ts': source }}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (task.busy) return;
          void task.run(async () => {
            const said = await linkHome(hestia, code);
            setCode('');
            await reload();
            return said;
          });
        }}
      >
        <Field
          label="Code from your computer at home"
          hint='The program hestia-sidecar shows it under "Link an app".'
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
        <button type="submit" disabled={task.busy}>
          Link
        </button>
      </form>

      {found && found.homes.length > 0 && (
        <ul className="list" aria-label="Homes">
          {found.homes.map((home) => (
            <li key={home.id}>
              <p className="text">{home.name}</p>
              <p className="label">
                {home.online ? 'online' : 'away'}, {home.linked ? 'linked' : 'not linked'}
              </p>
              {home.linked && (
                <button
                  type="button"
                  disabled={task.busy}
                  onClick={() =>
                    task.run(async () => {
                      await hestia.link.remove(home.id);
                      await reload();
                      return `${home.name} is forgotten here. Delete the app there too.`;
                    })
                  }
                >
                  Forget {home.name}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {found && found.services.length > 0 && (
        <>
          <Field
            label="Path to ask at home"
            value={path}
            onChange={(event) => setPath(event.target.value)}
          />
          <ul className="list" aria-label="Services at home">
            {found.services.map((service) => (
              <li key={service.id}>
                <p className="text">{service.name}</p>
                <p className="label">{service.classes.join(', ')}</p>
                <button
                  type="button"
                  disabled={task.busy}
                  onClick={() => show(service.name, () => askService(service, path))}
                >
                  Ask {service.name}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {found && found.routes.length > 0 && (
        <fieldset disabled={task.busy}>
          <legend className="label">Who makes the call</legend>
          {found.routes.map(({ id, name, online, readsTraffic }) => (
            <label key={id}>
              <input
                type="radio"
                name="route"
                checked={id === routeId}
                onChange={() => setRouteId(id)}
              />
              {name}
              {readsTraffic ? ', which can read it' : ', and Hestia cannot read it'}
              {!online && ' (away)'}
            </label>
          ))}
        </fieldset>
      )}
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!task.busy && route && URL.canParse(address)) {
            void show(`${address}, called by ${route.name}`, () =>
              askInternet(hestia, route.id, address),
            );
          }
        }}
      >
        <Field
          label="Address on the internet"
          type="url"
          placeholder="https://api.example.com/v1/models"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
        />
        <button type="submit" disabled={task.busy || !route}>
          Call
        </button>
      </form>
      {answer && (
        <>
          <p className="label">Answer from {answer.from}</p>
          <pre className="wrap">{answer.text}</pre>
        </>
      )}
      <button
        type="button"
        disabled={task.busy}
        onClick={() => task.run(async () => reload().then(() => undefined))}
      >
        Look again
      </button>
      {task.outcome}
    </Panel>
  );
}
