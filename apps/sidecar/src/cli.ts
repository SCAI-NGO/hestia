// SPDX-License-Identifier: AGPL-3.0-only
import { chmodSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { Hono } from 'hono';
import encodeQR from 'qr';
import { EnrolError } from './line.ts';
import { addLink, connect, Refused } from './links.ts';
import { Locked, type Store } from './store.ts';
import type { LineState } from './wire.ts';

const socketIn = (folder: string) => join(folder, 'control.sock');

export const usage = `hestia-sidecar             run the program
hestia-sidecar status      whether it is connected
hestia-sidecar connect CODE
                           connect it with Hestia, by the code from your account there
hestia-sidecar link NAME [--service SERVICE]... [--all]
                           let an app in: shows the QR code for it
hestia-sidecar help`;

/**
 * Lets the commands below reach the running program, which alone changes what is kept. It is a file in the data folder,
 * so it is open to whoever may read that folder anyway.
 */
export function openControl(folder: string, store: Store, line: { readonly state: LineState }) {
  const path = socketIn(folder);
  // Left over from a crash. Two programs on one folder would be a mistake, which the relay reports as `replaced`.
  rmSync(path, { force: true });
  const app = new Hono();
  app.onError((error, c) => {
    const told = error instanceof Refused || error instanceof EnrolError || error instanceof Locked;
    if (!told) console.error(error);
    return c.text(told ? error.message : 'Something went wrong. The log says more.', 400);
  });
  app.get('/status', (c) => c.text(line.state));
  app.post('/connect', async (c) => {
    await connect(store, await c.req.text());
    return c.text('Connected.');
  });
  app.post('/link', async (c) => {
    const { name, services, all } = (await c.req.json()) as Parameters<typeof link>[1];
    return c.text(link(store, { name, services, all }));
  });
  const server = Bun.serve({ unix: path, fetch: app.fetch });
  chmodSync(path, 0o600);
  return server;
}

function link(store: Store, asked: { name: string; services: string[]; all: boolean }): string {
  const known = store.content.services;
  if (known.length === 0) throw new Refused('no_services', 'There is no service yet.');
  const ids = known
    .filter(({ name }) => asked.all || asked.services.includes(name))
    .map(({ id }) => id);
  const unknown = asked.services.find((name) => !known.some((service) => service.name === name));
  if (unknown || ids.length === 0) {
    const names = known.map(({ name }) => `  --service "${name}"`).join('\n');
    throw new Refused(
      'no_services',
      `${unknown ? `There is no service "${unknown}".` : 'Say what the app may use.'} There are:\n${names}\nor --all for every one.`,
    );
  }
  return addLink(store, asked.name, ids);
}

const states: Record<LineState, string> = {
  none: 'Not connected with Hestia yet.',
  locked: 'Waiting for the password: open the pages and sign in.',
  offline: 'Hestia cannot be reached. Trying again.',
  online: 'Connected.',
  refused: 'Hestia no longer knows this program. Connect it again.',
  replaced: 'Another program with the same data has taken over, so this one has stopped.',
};

/** Runs one command. Returns what to say and the exit code. */
export async function command(
  folder: string,
  args: readonly string[],
): Promise<{ says: string; exit: number }> {
  const [name, ...rest] = args;
  const wrong = { says: usage, exit: 2 };
  const ask = async (path: string, body?: string) => {
    if (!existsSync(socketIn(folder))) throw new Error('gone');
    const response = await fetch(`http://localhost${path}`, {
      unix: socketIn(folder),
      ...(body !== undefined && { method: 'POST', body }),
    });
    return { says: await response.text(), exit: response.ok ? 0 : 1 };
  };
  try {
    switch (name) {
      case 'help':
        return { says: usage, exit: 0 };
      case 'status': {
        const { says } = await ask('/status');
        return { says: states[says as LineState] ?? says, exit: 0 };
      }
      case 'connect':
        return rest.length > 0 ? await ask('/connect', rest.join('')) : wrong;
      case 'link': {
        const { values, positionals } = parseArgs({
          args: rest,
          allowPositionals: true,
          options: { service: { type: 'string', multiple: true }, all: { type: 'boolean' } },
        });
        if (positionals.length !== 1) return wrong;
        const asked = {
          name: positionals[0],
          services: values.service ?? [],
          all: values.all ?? false,
        };
        const answer = await ask('/link', JSON.stringify(asked));
        return answer.exit === 0 ? { ...answer, says: show(answer.says) } : answer;
      }
      default:
        return wrong;
    }
  } catch (error) {
    if ((error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS')) return wrong;
    return { says: `The program is not running with its data in ${folder}.`, exit: 1 };
  }
}

/** Half as wide as with one character per dot, and white on black whatever the terminal's colours are. */
const picture = (code: string) =>
  encodeQR(code, 'ascii', { border: 2 })
    .split('\n')
    .filter(Boolean)
    .map((line) => `\u001b[97;40m${line}\u001b[0m`)
    .join('\n');

const show = (code: string) =>
  `${picture(code)}

Scan this with the app, or paste it there:

${code}

Whoever has it can use these services as this app. It is not shown again.`;
