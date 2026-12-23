// SPDX-License-Identifier: Apache-2.0
import { useContext, useState } from 'react';
import { Field, Panel, Refresh, useTask } from '../components.tsx';
import { type Connection as Connected, type Create, connect } from '../sdk/connect.ts';
import source from '../sdk/connect.ts?raw';

export function Connection({
  connection,
  signedIn,
  create,
}: {
  connection: Connected;
  signedIn: boolean;
  create: Create;
}) {
  const refresh = useContext(Refresh);
  const [address, setAddress] = useState(connection.server);
  const task = useTask(connection.problem);
  return (
    <Panel
      title="Connection"
      intro="Hestia asks you on its own page whether this app may in. The app never sees your password."
      file="src/sdk/connect.ts"
      source={source}
    >
      {signedIn ? (
        <div className="row">
          <p>
            Connected to <strong>{connection.server}</strong>
          </p>
          <button
            type="button"
            disabled={task.busy}
            onClick={() =>
              task.run(async () => {
                connection.hestia.vault.lock();
                await connection.hestia.signOut();
                await refresh();
                return 'Disconnected. What you stored stays on the server.';
              })
            }
          >
            Disconnect
          </button>
        </div>
      ) : (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (task.busy) return;
            task.run(async () => {
              await connect(create, address.trim());
              return undefined;
            });
          }}
        >
          <Field
            label="Your server"
            type="url"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
          />
          <button type="submit" className="primary" disabled={task.busy}>
            Connect
          </button>
        </form>
      )}
      {task.outcome}
    </Panel>
  );
}
