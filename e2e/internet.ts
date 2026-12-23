// SPDX-License-Identifier: AGPL-3.0-only

// Loaded into the two programs that call the internet, before they start. `https://api.synthetic.example:<port>` is
// then what listens on that port here, and nothing else is anywhere. How a proxy finds and checks a real address is
// tested in apps/net.
import { type Forward, Forwarder, Unreachable } from '../apps/net/src/index.ts';

Forwarder.prototype.forward = async ({ url, headers, ...call }: Forward) => {
  if (url.hostname !== 'api.synthetic.example') throw new Unreachable('No such name');
  const place = `http://127.0.0.1:${url.port}${url.pathname}${url.search}`;
  const init = { ...call, headers, redirect: 'manual', timeout: false, duplex: 'half' };
  return fetch(place, init as unknown as RequestInit);
};
