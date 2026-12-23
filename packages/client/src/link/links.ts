// SPDX-License-Identifier: Apache-2.0
import {
  Frame,
  type FrameType,
  fromBase64Url,
  LinkAccess,
  type LinkSecret,
  readJson,
  readLinkCode,
  Services,
  toBase64Url,
} from 'hestia-protocol';
import * as v from 'valibot';
import { type Api, read } from '../api.ts';
import { HestiaError } from '../http.ts';
import type { OAuth } from '../oauth.ts';
import { linkCollection, type Records } from '../records.ts';
import type { TokenStore } from '../store.ts';
import { LinkConnection, notLinked, offline } from './connection.ts';
import { failureOf, fetchOf } from './fetch.ts';
import { webSocketOf } from './socket.ts';

/** A computer at home. */
export interface Home {
  readonly id: string;
  readonly name: string;
  readonly online: boolean;
  /** Whether this app has a link to it. */
  readonly linked: boolean;
}

export interface Service {
  readonly id: string;
  readonly name: string;
  /** What it speaks, such as `llm::ollama`. */
  readonly classes: readonly string[];
  readonly home: Home;
  /** For libraries that want a base address. It is made up and leads nowhere without the two below. */
  readonly url: string;
  readonly fetch: typeof fetch;
  readonly WebSocket: typeof WebSocket;
}

export interface Link {
  /**
   * Takes the code that the program at home shows for this app, and tries it at once, so the program must be running.
   * All of the person's devices with this app have it from then on. Another code for the same home takes its place.
   */
  add(code: string): Promise<Home>;
  /** All homes of the person, also those without a link. */
  homes(): Promise<Home[]>;
  /** Forgets the link on all devices. The program at home keeps its side until it is deleted there. */
  remove(id: string): Promise<void>;
}

/** All links in one record. */
const Kept = v.object({
  links: v.record(v.string(), v.object({ link: v.string(), key: v.string() })),
  /** Who makes calls to the internet: a home, or `hestia`. Missing until there was a first link or a choice. */
  route: v.exactOptional(v.string()),
});
type Kept = v.InferOutput<typeof Kept>;
const place = { collection: linkCollection, key: 'links' };

/** What this device has last read of it. */
const Seen = v.object({ id: v.string(), rev: v.number(), route: v.string() });

/** A name no server has: `.invalid` is reserved for that. One per service, so that a mistake is noticed. */
function addressOf(id: string): string {
  const label = [...new TextEncoder().encode(id)].map((byte) => byte.toString(16).padStart(2, '0'));
  return `https://${label.join('').slice(0, 60)}.home.invalid`;
}

/** The parts of a client that this needs. */
export interface LinkParts {
  readonly api: Api;
  readonly oauth: OAuth;
  /** With the SDK's own collection. */
  readonly records: Records;
  readonly store: TokenStore;
  readonly domain: string;
}

/** `end` closes all connections. They come back with the next request, if the vault is open then. */
export function linkOf({ api, oauth, records, store, domain }: LinkParts) {
  const seenAt = `route:${domain}`;
  const connections = new Map<string, Promise<LinkConnection>>();
  let ended = 0;

  const access = async () => read(await api('/link/homes', { method: 'GET' }), LinkAccess);

  const kept = async (): Promise<{ base: number } & Kept> => {
    const [record] = (await records.get([place])).records;
    const base = record?.rev ?? 0;
    const known = record?.state === 'ok' ? v.parse(Kept, record.value) : { links: {} };
    // The server would like to be the one that reads the calls if it meant no good, and could keep the choice of a
    // home to itself, or bring an older one. What this device has seen before counts then.
    const id = await records.idOf(place.collection, place.key);
    const seen = v.safeParse(Seen, await store.get(seenAt));
    if (seen.success && seen.output.id === id) {
      if (record?.state !== 'ok' || base < seen.output.rev) {
        return { base, ...known, route: seen.output.route };
      }
      if (base === seen.output.rev) return { base, ...known };
    }
    if (known.route !== undefined) await note(base, known.route);
    return { base, ...known };
  };
  const note = async (rev: number, route: string) =>
    store.set(seenAt, { id: await records.idOf(place.collection, place.key), rev, route });

  /** Another device may do the same at the same time. */
  const change = async (edit: (kept: Kept) => Kept): Promise<void> => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const { base, ...before } = await kept();
      const value = edit(before);
      const { results } = await records.write([{ ...place, base, value }]);
      if (results[0]?.status !== 'ok') continue;
      if (value.route !== undefined) await note(results[0].rev, value.route);
      return;
    }
    throw new HestiaError('unreachable', 'Another device was faster. Try again.');
  };

  const open = async (home: string, secret: LinkSecret, onEnd: () => void) => {
    const url = `${(await oauth.server()).api.replace(/^http/, 'ws')}/link/connect`;
    return LinkConnection.open({
      url,
      home,
      secret,
      access: () => oauth.access(),
      renew: (stale) => oauth.renew(stale),
      onEnd,
    });
  };

  const connect = async (home: string): Promise<LinkConnection> => {
    const before = connections.get(home);
    const running = await before?.catch(() => undefined);
    if (running?.usable) return running;
    // Somebody else has seen the same and is faster.
    const other = connections.get(home);
    if (other && other !== before) return other;
    const start = ended;
    const forget = () => {
      if (connections.get(home) === next) connections.delete(home);
    };
    const next: Promise<LinkConnection> = (async () => {
      const link = (await kept()).links[home];
      const [homeId, linkId, key] = [home, link?.link, link?.key].map((id) =>
        fromBase64Url(id ?? ''),
      );
      if (!link || !homeId || !linkId || !key) throw notLinked();
      const connection = await open(home, { homeId, linkId, key }, forget);
      if (start === ended) return connection;
      connection.end();
      throw new HestiaError('locked', 'The app is locked. Unlock it first.');
    })();
    connections.set(home, next);
    next.catch(forget);
    running?.retire();
    return next;
  };

  const servicesAt = async (connection: LinkConnection): Promise<Services['services']> =>
    (await askAt(connection, Frame.SERVICES, undefined, Services)).services;

  const homes = async (): Promise<Home[]> => {
    const [{ homes: all }, { links }] = await Promise.all([access(), kept()]);
    return all.map((home) => ({ ...home, linked: Object.hasOwn(links, home.id) }));
  };

  const link: Link = {
    async add(code) {
      const secret = readLinkCode(code);
      if (secret === 'enrolment_code') {
        throw new HestiaError(
          'bad_code',
          'This is the code for the program at home. The app needs the one from "Link an app" there.',
        );
      }
      if (!secret) {
        throw new HestiaError('bad_code', 'This is not a code for a link. Copy the whole code.');
      }
      const id = toBase64Url(secret.homeId);
      const home = (await access()).homes.find((one) => one.id === id);
      if (!home) {
        throw new HestiaError(
          'bad_code',
          'This code belongs to a home that is connected to another account or another Hestia.',
        );
      }
      // Tried before it is kept: whoever has just scanned it hears at once if it does not work.
      const trial = await open(id, secret, () => {}).catch((error) => {
        if (!(error instanceof HestiaError) || error.code !== 'not_linked') throw error;
        throw new HestiaError('bad_code', 'This link was deleted at home. Make a new one there.');
      });
      try {
        await servicesAt(trial);
      } finally {
        trial.end();
      }
      const { linkId, key } = secret;
      const link = { link: toBase64Url(linkId), key: toBase64Url(key) };
      // The first home makes the calls to the internet too, since Hestia would see them. Another one is a choice.
      await change(({ links, route = id }) => ({ links: { ...links, [id]: link }, route }));
      void connections.get(id)?.then(
        (old) => old.end(),
        () => {},
      );
      connections.delete(id);
      return { ...home, linked: true };
    },
    homes,
    async remove(id) {
      // If it was the one for calls to the internet, it stays so: these must not go through Hestia by themselves.
      await change(({ links: { [id]: _, ...links }, ...rest }) => ({ ...rest, links }));
      const connection = await connections.get(id)?.catch(() => undefined);
      connection?.end();
    },
  };

  const services = async (classes: readonly string[] = []): Promise<Service[]> => {
    const linked = (await homes()).filter((home) => home.linked);
    const answers = await Promise.allSettled(
      linked.map(async (home) => {
        if (!home.online) throw offline();
        return { home, services: await servicesAt(await connect(home.id)) };
      }),
    );
    const there = answers.flatMap((answer) => (answer.status === 'fulfilled' ? answer.value : []));
    const [failed] = answers.flatMap((answer) =>
      answer.status === 'rejected' ? [answer.reason] : [],
    );
    if (failed && there.length === 0) throw failed;
    return there.flatMap(({ home, services: all }) =>
      all
        .filter(
          (service) =>
            classes.length === 0 || service.classes.some((name) => classes.includes(name)),
        )
        .map((service): Service => {
          const reached = { ...service, url: addressOf(service.id) };
          const line = () => connect(home.id);
          return {
            ...reached,
            home,
            fetch: fetchOf(reached, line),
            WebSocket: webSocketOf(reached, line),
          };
        }),
    );
  };

  const end = () => {
    ended++;
    for (const connection of connections.values()) {
      void connection.then(
        (open) => open.end(),
        () => {},
      );
    }
    connections.clear();
  };

  return {
    link,
    services,
    end,
    connect,
    /** Who makes calls to the internet, if that was ever chosen. */
    route: async () => (await kept()).route,
    choose: (route: string) => change((before) => ({ ...before, route })),
  };
}

const answerMs = 20_000;

/** Asks something at home that has one short answer of the same type. */
export function askAt<const S extends v.GenericSchema>(
  connection: LinkConnection,
  type: FrameType,
  question: Uint8Array | undefined,
  answer: S,
  patience = answerMs,
): Promise<v.InferOutput<S>> {
  return new Promise((resolve, reject) => {
    // The relay keeps the line alive even if nothing comes from home any more.
    const timer = setTimeout(() => {
      connection.drop(stream);
      reject(new HestiaError('unreachable', 'The computer at home does not answer.'));
    }, patience);
    const stream = connection.add({
      frame(answered, payload) {
        clearTimeout(timer);
        connection.drop(stream);
        if (answered === type) resolve(readJson(answer, payload));
        else reject(failureOf(payload, 'home'));
      },
      lost() {
        clearTimeout(timer);
        reject(new HestiaError('unreachable', 'The connection broke off.'));
      },
    });
    connection.mux.post(type, stream, question);
  });
}
