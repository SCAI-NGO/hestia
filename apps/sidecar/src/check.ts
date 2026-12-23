// SPDX-License-Identifier: AGPL-3.0-only

// For tools/sidecar-check.sh only: an app that uses a service at home, through the real Hestia and the real program.
import { Frame, readLinkCode, relayReady, type Services } from 'hestia-protocol';
import { App } from './testing.ts';

const [server = '', token = '', code = '', marker = ''] = process.argv.slice(2);
const read = readLinkCode(code);
if (!read || read === 'enrolment_code') throw new Error('not a code for an app');
const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
const [id, key, home] = [text(read.linkId), text(read.key), text(read.homeId)];
const { homeId } = read;

async function use(): Promise<void> {
  const socket = new WebSocket(`${server.replace('http', 'ws')}/api/v1/link/connect`, {
    headers: { Origin: 'http://localhost:5173' },
  });
  socket.binaryType = 'arraybuffer';
  try {
    let app: App | undefined;
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => socket.send(JSON.stringify({ token, home }));
      socket.onclose = (event) => reject(new Error(`closed with ${event.code}`));
      socket.onmessage = ({ data }) => {
        if (data === relayReady) resolve();
        else if (typeof data !== 'string') app?.receive(new Uint8Array(data));
      };
    });
    app = new App({ id, key, name: '', services: [], targets: [] }, homeId, (message) =>
      socket.send(new Uint8Array(message)),
    );
    await app.until(() => app?.mux !== undefined);
    app.mux.post(Frame.SERVICES, 0);
    await app.until(() => app?.has(0, Frame.SERVICES) ?? false);
    const offered = app.json(0, Frame.SERVICES) as Services;
    await app.request(
      1,
      { service: offered.services[0]?.id ?? '', method: 'POST', path: `/echo?${marker}` },
      new TextEncoder().encode(marker),
    );
    const answer = await app.answer(1);
    if (answer.status !== 200 || answer.text !== `/echo?${marker} ${marker}`) {
      throw new Error(`answered ${JSON.stringify(answer)}`);
    }
  } finally {
    socket.close();
  }
}

// After a restart both sides need a moment.
const limit = Date.now() + 60_000;
for (;;) {
  try {
    await use();
    process.exit(0);
  } catch (error) {
    if (Date.now() > limit) throw error;
    await Bun.sleep(1000);
  }
}
