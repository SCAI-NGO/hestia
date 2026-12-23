// SPDX-License-Identifier: AGPL-3.0-only

// What Caddy does (caddy/Caddyfile): one address for the server, the relay and the proxy.
import { createServer, request, type Server } from 'node:http';
import { connect, type Socket } from 'node:net';

const lines = ['/api/v1/link/connect', '/link/connect'];

export interface Front {
  readonly server: Server;
  /** What the relay has sent. In this direction WebSockets hide nothing by themselves. */
  readonly relayed: Buffer[];
  end(): void;
}

export function serveFront(corePort: number, relayPort: number, proxyPort: number): Front {
  const relayed: Buffer[] = [];
  const sockets = new Set<Socket>();
  const server = createServer((incoming, outgoing) => {
    const { method, headers, url: path } = incoming;
    const port = path === '/api/v1/proxy' ? proxyPort : corePort;
    const onward = request({ host: '127.0.0.1', port, method, headers, path }, (answer) => {
      outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
      // Before the first event: an open list of changes would otherwise look like no answer.
      outgoing.flushHeaders();
      answer.pipe(outgoing);
      answer.on('error', () => outgoing.destroy());
    });
    onward.on('error', () => outgoing.destroy());
    outgoing.on('close', () => onward.destroy());
    incoming.pipe(onward);
  });
  server.on('upgrade', (incoming, client: Socket, head) => {
    if (!lines.includes(incoming.url ?? '')) return client.destroy();
    const relay = connect(relayPort, '127.0.0.1', () => {
      const names = incoming.rawHeaders;
      const fields = names.flatMap((name, i) => (i % 2 ? [] : [`${name}: ${names[i + 1]}\r\n`]));
      relay.write(`GET ${incoming.url} HTTP/1.1\r\n${fields.join('')}\r\n`);
      relay.write(head);
      client.pipe(relay).pipe(client);
    });
    relay.on('data', (chunk: Buffer) => relayed.push(chunk));
    for (const [socket, other] of [
      [client, relay],
      [relay, client],
    ] as const) {
      sockets.add(socket);
      // As Caddy does. Otherwise each small message waits 40 ms for company.
      socket.setNoDelay(true);
      socket.on('error', () => other.destroy());
      socket.on('close', () => {
        sockets.delete(socket);
        other.destroy();
      });
    }
  });
  return {
    server,
    relayed,
    end() {
      for (const socket of sockets) socket.destroy();
    },
  };
}
