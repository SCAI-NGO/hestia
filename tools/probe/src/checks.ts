// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from 'node:crypto';
import { HestiaError } from 'hestia-client';
import {
  AuthState,
  BlobsResponse,
  ChangesResponse,
  Discovery,
  EnrolResponse,
  EnvelopeResult,
  EnvelopesResponse,
  HeadsResponse,
  InvitationLink,
  KeyEnvelope,
  LinkAccess,
  limits,
  NewHomeResponse,
  People,
  ProxyAccess,
  readEnrolmentCode,
  ServerState,
  Storage,
  TargetAnswer,
  Targets,
  Usage,
} from 'hestia-protocol';
import { Account, type Credentials } from './account.ts';
import { App, origin } from './app.ts';
import { type Connection, parse, Refused } from './connection.ts';
import { download, remove, sendPart, start, upload } from './files.ts';
import { collection, type Device, type Library, passphrase } from './library.ts';
import { readMetrics } from './metrics.ts';
import { content, feedEnd, idOf, Shelf } from './records.ts';
import { Signal } from './signal.ts';

/** An app of its own beside the main one, for what ends an access or must not be shared. */
export const secondDomain = 'hestia.probe.second';

export interface Subject {
  readonly connection: Connection;
  readonly app: App;
  readonly shelf: Shelf;
  /** Only if this run was given the password. */
  readonly account: Account | undefined;
  readonly credentials: Credentials | undefined;
  /** Devices that use the client library. Only with the password, as each has to be let in. */
  readonly library: Library | undefined;
  readonly metricsUrl: string | undefined;
}

export interface Check {
  readonly name: string;
  /** What it cannot do without. */
  readonly needs?: 'password' | 'metrics';
  /** Throws if something is wrong. May say more about what it saw. */
  readonly run: (subject: Subject) => Promise<string | undefined>;
}

function expect(condition: unknown, otherwise: string): asserts condition {
  if (!condition) throw new Error(otherwise);
}

/** The status with which the server refuses `work`. */
async function refusal(work: Promise<unknown>): Promise<number> {
  try {
    await work;
  } catch (error) {
    if (error instanceof Refused) return error.status;
    throw error;
  }
  return 200;
}

const accountOf = ({ account }: Subject): Account => {
  expect(account, 'this check needs the password');
  return account;
};

const libraryOf = ({ library }: Subject): Library => {
  expect(library, 'this check needs the password');
  return library;
};

/** The code with which the client library refuses `work`. */
async function errorCode(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    if (error instanceof HestiaError) return error.code;
    throw error;
  }
  return 'no error';
}

/** Writes on top of whatever is there, as `value`. */
async function save({ hestia }: Device, key: string, value: unknown): Promise<void> {
  const [found] = (await hestia.records.get([{ collection, key }])).records;
  const write = { collection, key, base: found?.rev ?? 0, value };
  const [result] = (await hestia.records.write([write])).results;
  expect(result?.status === 'ok', `writing a record: ${result?.status}`);
}

async function load({ hestia }: Device, key: string): Promise<unknown> {
  const [found] = (await hestia.records.get([{ collection, key }])).records;
  expect(found?.state === 'ok', `reading a record: ${found?.state ?? 'nothing there'}`);
  return found.value;
}

export const checks: readonly Check[] = [
  {
    name: 'server answers and says what it is',
    run: async ({ connection }) => {
      const health = await connection.ask('/healthz');
      expect(((await health.json()) as { status?: unknown }).status === 'ok', 'it is not well');
      const { version, mode } = await connection.read(Discovery, '/.well-known/hestia');
      return `version ${version}, ${mode} mode`;
    },
  },
  {
    name: 'pages are there, with their security headers',
    run: async ({ connection }) => {
      const page = await connection.ask('/');
      expect((await page.text()).includes('<html'), 'there is no page at /');
      const policy = page.headers.get('Content-Security-Policy') ?? '';
      expect(policy.includes("frame-ancestors 'none'"), 'the page may be framed by others');
      expect(page.headers.get('X-Content-Type-Options') === 'nosniff', 'nosniff is missing');
      // Over http there would be nothing to insist on.
      const insists = page.headers.has('Strict-Transport-Security');
      expect(insists === connection.origin.startsWith('https:'), 'https is not insisted on');
      return undefined;
    },
  },
  {
    name: 'account exists, and the public address shows no metrics',
    run: async ({ connection }) => {
      const state = await connection.read(AuthState, '/auth/state');
      expect(!state.needsSetup, 'the server says that it has no account');
      expect(!state.signedIn, 'the server takes a stranger for signed in');
      const { status } = await connection.fetch('/metrics');
      expect(status === 404, `/metrics answers ${status} on the public address`);
      return undefined;
    },
  },
  {
    name: 'a wrong password is refused',
    needs: 'password',
    run: async ({ connection, credentials }) => {
      const password = `${credentials?.password}-wrong`;
      const username = credentials?.username ?? '';
      const entered = await Account.signIn(connection, { username, password }).then(
        () => true,
        (error: Error) => {
          if (!error.message.includes('wrong')) throw error;
          return false;
        },
      );
      expect(!entered, 'a wrong password signs in');
      return undefined;
    },
  },
  {
    name: 'nobody gets in without a token, or from an unknown origin',
    run: async ({ connection, app }) => {
      const path = '/api/v1/records/changes?since=0';
      expect((await connection.fetch(path)).status === 401, 'records without a token');
      const forged = { Authorization: `Bearer ${randomBytes(32).toString('base64url')}` };
      expect(
        (await connection.fetch(path, { headers: forged })).status === 401,
        'records with a forged token',
      );
      const allowed = async (from: string) => {
        const headers = { ...(await app.headers()), Origin: from };
        const answer = await connection.fetch(path, { headers });
        return answer.headers.get('Access-Control-Allow-Origin');
      };
      expect((await allowed(origin)) === origin, 'an approved app is shut out by CORS');
      expect((await allowed('https://stranger.invalid')) === null, 'any origin may read answers');
      return undefined;
    },
  },
  {
    name: 'access is renewed',
    run: async ({ app }) => {
      // Not the access token: two made in the same second are equal.
      expect(await app.renew(), 'the refresh token stayed the same');
      await app.ask('/records/changes?since=0&bodies=false');
      return undefined;
    },
  },
  {
    name: 'a record is written, read and changed',
    run: async ({ shelf }) => {
      for (const bytes of [900, 1200]) {
        const body = content(bytes);
        await shelf.write([0], { body });
        const [record] = await shelf.get([0]);
        expect(record?.body === body, 'it comes back different');
        expect(record.rev === shelf.revision(0), 'it comes back with another revision');
      }
      return undefined;
    },
  },
  {
    name: 'the second of two writers is told, and overwrites nothing',
    run: async ({ shelf }) => {
      const late = shelf.item(0, { body: content(300) });
      const body = content(300);
      await shelf.write([0], { body });
      const [result] = (await shelf.send([late])).results;
      expect(result?.status === 'conflict', `the answer is ${result?.status}`);
      expect(result.current?.body === body, 'the conflict does not show the current record');
      expect((await shelf.get([0]))[0]?.body === body, 'the record was overwritten');
      return undefined;
    },
  },
  {
    name: 'a batch is written whole or not at all, unless asked otherwise',
    run: async ({ shelf }) => {
      const wrong = { ...shelf.item(1, { body: content(100) }), base: shelf.revision(1) + 7 };
      const items = [shelf.item(2, { body: content(100) }), { ...wrong, rev: wrong.base + 1 }];
      const before = (await shelf.get([2]))[0]?.rev;
      const whole = (await shelf.send(items)).results.map(({ status }) => status);
      expect(`${whole}` === 'not_written,conflict', `mode all answers ${whole}`);
      expect((await shelf.get([2]))[0]?.rev === before, 'mode all wrote a part');
      const each = (await shelf.send(items, 'each')).results.map(({ status }) => status);
      expect(`${each}` === 'ok,conflict', `mode each answers ${each}`);
      await shelf.open(shelfSize);
      await shelf.write([2], { body: content(100) });
      return undefined;
    },
  },
  {
    name: 'other devices learn what has changed, in order',
    run: async ({ app, shelf }) => {
      const since = await feedEnd(app);
      const body = content(500);
      await shelf.write([3, 4, 5], { body });
      await shelf.write([3], { body });
      const path = `/records/changes?since=${since}`;
      const full = await parse(ChangesResponse, await app.ask(path), path);
      const ids = full.records.map(({ id }) => id);
      expect(`${ids}` === `${[4, 5, 3].map((i) => shelf.id(i))}`, 'not each record once, by time');
      expect(
        full.records.every((record) => record.body === body),
        'a body is wrong',
      );
      const heads = await parse(HeadsResponse, await app.ask(`${path}&bodies=false`), path);
      expect(
        `${heads.records.map(({ id }) => id)}` === `${ids}`,
        'the feed without bodies differs',
      );
      return undefined;
    },
  },
  {
    name: 'a deleted record leaves a marker',
    run: async ({ shelf }) => {
      await shelf.write([5], { body: 'AAAA', deleted: true });
      const [record] = await shelf.get([5]);
      expect(record?.deleted === true, 'it is not marked as deleted');
      return undefined;
    },
  },
  {
    name: 'the limits hold',
    run: async ({ app, shelf }) => {
      const big = content(limits.recordBytes);
      await shelf.write([6], { body: big });
      expect((await shelf.get([6]))[0]?.body === big, 'a record of 2 MiB comes back different');
      const send = (items: readonly unknown[]) =>
        refusal(app.ask('/records/batch', { method: 'POST', body: { items } }));
      const larger = await send([shelf.item(6, { body: content(limits.recordBytes + 1) })]);
      expect(larger === 413, `a record over 2 MiB gets ${larger} instead of 413`);
      const item = shelf.item(7, { body: 'AAAA' });
      const many = await send(new Array(limits.batchItems + 1).fill(item));
      expect(many >= 400 && many < 500, `101 records in one batch get ${many}`);
      return undefined;
    },
  },
  {
    name: 'an app sees how much it has stored',
    run: async ({ app, shelf }) => {
      const usage = async () => parse(Usage, await app.ask('/usage'), '/usage');
      await shelf.write([8], { body: 'AAAA' });
      const before = await usage();
      await shelf.write([8], { body: content(5000) });
      const { bytes, left } = await usage();
      const grown = bytes - before.bytes;
      expect(grown > 4900 && grown < 5100, `5,000 bytes more count as ${grown}`);
      return left === null ? 'there is no limit' : `${left} bytes are left`;
    },
  },
  {
    name: 'other devices hear of a change at once',
    run: async ({ connection, app, shelf }) => {
      const signal = await Signal.open(connection, app);
      try {
        const start = performance.now();
        await signal.until(await shelf.write([8], { body: content(100) }), 2000);
        return `${Math.round(performance.now() - start)} ms from sending to hearing`;
      } finally {
        signal.close();
      }
    },
  },
  {
    name: 'key envelopes are kept, and two devices cannot overwrite each other',
    run: async ({ app }) => {
      const path = '/envelopes/hestia-probe';
      const put = async (base: number, body: string, expiresIn?: number) => {
        const call = {
          method: 'PUT',
          body: { base, body, ...(expiresIn && { expiresIn }) },
        } as const;
        return parse(EnvelopeResult, await app.ask(path, call, [200, 409]), path);
      };
      // An earlier run may have been stopped here.
      await app.ask(path, { method: 'DELETE' }, [200, 204, 404]);
      const body = content(64);
      const first = await put(0, body);
      expect(first.status === 'ok', 'it cannot be stored');
      const stored = await parse(KeyEnvelope, await app.ask(path), path);
      expect(stored.body === body, 'it comes back different');
      expect((await put(0, content(64))).status === 'conflict', 'it was overwritten');
      const list = await parse(EnvelopesResponse, await app.ask('/envelopes'), '/envelopes');
      expect(
        list.envelopes.some(({ label }) => label === 'hestia-probe'),
        'the list lacks it',
      );
      const second = await put(first.rev, body, 2);
      expect(second.status === 'ok', 'it cannot be replaced');
      await Bun.sleep(3100);
      const { status } = await app.fetch(path);
      expect(status === 404, `after its end it still answers ${status}`);
      return undefined;
    },
  },
  {
    name: 'a file is stored, also after a break, and given out whole or in part',
    run: async ({ app }) => {
      const id = idOf('file');
      // An earlier run may have been stopped here.
      await remove(app, id);
      const bytes = randomBytes(6 * 1024 * 1024 + 7);
      try {
        await start(app, id, bytes.length);
        const half = 3 * 1024 * 1024;
        await sendPart(app, id, 0, bytes.subarray(0, half));
        const there = await start(app, id, bytes.length);
        expect(there === half, `after a break the server has ${there} bytes instead of ${half}`);
        const { size } = await upload(app, id, bytes);
        expect(size === bytes.length, 'its size is wrong');
        expect(bytes.equals(await download(app, id)), 'it comes back different');
        const part = await download(app, id, half - 5, half + 5);
        expect(bytes.subarray(half - 5, half + 6).equals(part), 'a part of it is wrong');
        const list = await parse(BlobsResponse, await app.ask('/blobs'), '/blobs');
        expect(
          list.blobs.some((blob) => blob.id === id && blob.size === size),
          'the list lacks it',
        );
      } finally {
        await remove(app, id);
      }
      const { status } = await app.fetch(`/blobs/${id}`);
      expect(status === 404, `after deleting it, the server still answers ${status}`);
      return undefined;
    },
  },
  {
    name: 'a file that arrives damaged is refused',
    run: async ({ app }) => {
      const id = idOf('damaged file');
      await remove(app, id);
      await start(app, id, 1000);
      await sendPart(app, id, 0, randomBytes(1000));
      const call = { method: 'POST', body: { sha256: content(32) } } as const;
      const status = await refusal(app.ask(`/blobs/${id}/commit`, call));
      expect(status === 409, `a wrong checksum gets ${status}`);
      expect((await app.fetch(`/blobs/${id}`)).status === 404, 'it was stored all the same');
      return undefined;
    },
  },
  {
    name: 'two apps of one person cannot see each other',
    needs: 'password',
    run: async (subject) => {
      const { connection, shelf } = subject;
      await shelf.write([9], { body: content(100) });
      const other = await App.connect(connection, accountOf(subject), secondDomain);
      try {
        const records = [{ collection: shelf.collection, id: shelf.id(9) }];
        const call = { method: 'POST', body: { records } } as const;
        const answer = (await (await other.ask('/records/get', call)).json()) as {
          records: unknown[];
        };
        expect(answer.records[0] === null, 'one reads what the other has stored');
        expect((await feedEnd(other)) === 0, 'one is told what the other has changed');
      } finally {
        await other.disconnect();
      }
      const { status } = await other.fetch('/records/changes?since=0');
      expect(status === 401, `after disconnecting, the app still gets ${status}`);
      return undefined;
    },
  },
  {
    name: 'a removed app can reach nothing more',
    needs: 'password',
    run: async (subject) => {
      const account = accountOf(subject);
      const other = await App.connect(subject.connection, account, secondDomain);
      const listed = async () => (await account.apps()).some((app) => app.domain === secondDomain);
      expect(await listed(), 'the list of apps lacks it');
      await account.removeApp({ origin, domain: secondDomain });
      expect(!(await listed()), 'the list of apps still has it');
      const { status } = await other.fetch('/records/changes?since=0');
      expect(status === 401, `its token still gets ${status}`);
      const renewed = await refusal(other.renew());
      expect(renewed === 400, `its renewal gets ${renewed}`);
      return undefined;
    },
  },
  {
    name: 'what an app has stored is deleted only with the password, and then all of it',
    needs: 'password',
    run: async (subject) => {
      const { connection, credentials } = subject;
      expect(credentials, 'this check needs the password');
      const account = accountOf(subject);
      const domain = secondDomain;
      const stored = async () => {
        const { apps } = await parse(Storage, await account.ask('/auth/storage'), 'the storage');
        return apps.find((app) => app.domain === domain)?.bytes ?? 0;
      };
      const other = await App.connect(connection, account, domain);
      const shelf = new Shelf(other, 'deleted');
      await shelf.open(1);
      await shelf.write([0], { body: content(3000) });
      expect((await stored()) > 3000, 'the page does not show what is stored');
      const unconfirmed = account.ask('/auth/storage/delete', { domain, proof: 'none' });
      expect((await refusal(unconfirmed)) === 403, 'it goes without the password');
      const proof = await account.confirm(credentials);
      await account.ask('/auth/storage/delete', { domain, proof });
      expect((await stored()) === 0, 'something is left');
      const { status } = await other.fetch('/records/changes?since=0');
      expect(status === 401, `the app still gets ${status}`);
      const again = await App.connect(connection, account, domain);
      try {
        const [record] = await new Shelf(again, 'deleted').get([0]);
        expect(record === null, 'the record is still there');
      } finally {
        await account.removeApp({ origin, domain });
      }
      return undefined;
    },
  },
  {
    // It is not changed: that would sign the person out everywhere else.
    name: 'a new password needs the old one',
    needs: 'password',
    run: async (subject) => {
      const body = { proof: 'none', flowId: 'none', registrationRecord: 'AAAA' };
      const refused = await refusal(accountOf(subject).ask('/auth/password/finish', body));
      expect(refused === 403, `without the old one the answer is ${refused}`);
      return undefined;
    },
  },
  {
    name: 'an admin sees how the server is doing',
    needs: 'password',
    run: async (subject) => {
      const answer = accountOf(subject).ask('/auth/server');
      const status = await refusal(answer);
      if (status === 403) return 'this account is no admin';
      const { freeBytes, reserveBytes, lastBackup } = await parse(
        ServerState,
        await answer,
        'the server',
      );
      expect(freeBytes > reserveBytes, 'the disk is full: nothing new can be stored');
      const backup = lastBackup === null ? 'never' : new Date(lastBackup * 1000).toISOString();
      return `${Math.floor(freeBytes / 1024 ** 3)} GiB free, last backup: ${backup}`;
    },
  },
  {
    name: 'an app calls only what the person allows',
    needs: 'password',
    run: async (subject) => {
      const { connection } = subject;
      const { features } = await connection.read(Discovery, '/.well-known/hestia');
      if (!features.includes('proxy')) return 'the proxy is switched off here';
      const account = accountOf(subject);
      const target = { domain: secondDomain, origin: 'https://probe.invalid' };
      const app = await App.connect(connection, account, secondDomain, undefined, ['proxy']);
      const known = async () =>
        (await parse(ProxyAccess, await app.ask('/proxy/targets'), 'the targets')).targets;
      try {
        const body = { origin: target.origin };
        const asked = await app.ask('/proxy/targets', { method: 'POST', body });
        const { status } = await parse(TargetAnswer, asked, 'asking');
        expect(status === 'waiting', `asking alone makes it "${status}"`);
        const { apps } = await parse(Targets, await account.ask('/auth/targets'), 'the page');
        expect(
          apps.some(({ targets }) => targets.some(({ origin }) => origin === target.origin)),
          'the person is not asked',
        );
        await account.ask('/auth/targets/approve', target);
        expect((await known())[0]?.approved, 'the approval does not count');
        await account.ask('/auth/targets/end', target);
        expect((await known()).length === 0, 'it can be reached after its removal');
        const home = { method: 'POST', body: { origin: 'https://192.168.1.1' } } as const;
        expect((await refusal(app.ask('/proxy/targets', home))) === 400, 'it may ask for a home');
      } finally {
        await account.removeApp({ origin, domain: secondDomain });
      }
      return undefined;
    },
  },
  {
    name: 'a computer at home gets its credential once, and loses it when removed',
    needs: 'password',
    run: async (subject) => {
      const { connection } = subject;
      const { features } = await connection.read(Discovery, '/.well-known/hestia');
      if (!features.includes('link')) return 'home links are switched off here';
      const account = accountOf(subject);
      const { id, code } = await parse(
        NewHomeResponse,
        await account.ask('/auth/homes', { name: 'hestia-probe' }),
        'adding a home link',
      );
      let app: App | undefined;
      try {
        const body = { secret: readEnrolmentCode(code)?.secret };
        const enrol = { method: 'POST', body } as const;
        const { credential } = await connection.read(EnrolResponse, '/link/enrol', enrol);
        expect((await refusal(connection.ask('/link/enrol', enrol))) === 410, 'it works twice');
        const ask = { headers: { Authorization: `Bearer ${credential}` } };
        await connection.ask('/link/home', ask);
        app = await App.connect(connection, account, secondDomain, undefined, ['link']);
        const access = await parse(LinkAccess, await app.ask('/link/homes'), 'the home links');
        expect(access.homes.find((home) => home.id === id)?.online, 'the app does not see it');
        await account.ask('/auth/homes/end', { id });
        expect((await refusal(connection.ask('/link/home', ask))) === 401, 'it still works');
      } finally {
        await account.ask('/auth/homes/end', { id });
        await app?.disconnect();
      }
      return undefined;
    },
  },
  {
    // Nobody joins: that account would stay for 30 days.
    name: 'an invitation needs the password, and is good until it is withdrawn',
    needs: 'password',
    run: async (subject) => {
      const { connection, credentials } = subject;
      const { mode } = await connection.read(Discovery, '/.well-known/hestia');
      if (mode !== 'pro') return 'this server is for one person';
      expect(credentials, 'this check needs the password');
      const account = accountOf(subject);
      const { managesPeople } = await parse(AuthState, await account.ask('/auth/state'), 'state');
      if (!managesPeople) return 'this account is no admin';
      const wanted = { role: 'member', days: 1, username: 'hestia-probe' };
      const unconfirmed = account.ask('/auth/people/invite', { ...wanted, proof: 'none' });
      expect((await refusal(unconfirmed)) === 403, 'it goes without the password');
      const proof = await account.confirm(credentials);
      const { link } = await parse(
        InvitationLink,
        await account.ask('/auth/people/invite', { ...wanted, proof }),
        'inviting',
      );
      const listed = async () =>
        (await parse(People, await account.ask('/auth/people'), 'people')).invitations.filter(
          ({ username }) => username === wanted.username,
        );
      const headers = { Origin: connection.origin };
      const body = { secret: link.split('#')[1] };
      const look = () => connection.ask('/auth/join/look', { method: 'POST', headers, body });
      try {
        await look();
        await look();
      } finally {
        for (const { id } of await listed()) await account.ask('/auth/people/withdraw', { id });
      }
      expect((await refusal(look())) === 410, 'it works after its withdrawal');
      return undefined;
    },
  },
  {
    name: 'signing out ends the sign-in',
    needs: 'password',
    run: async ({ connection, credentials }) => {
      expect(credentials, 'this check needs the password');
      const account = await Account.signIn(connection, credentials);
      expect(await account.signedIn(), 'the sign-in does not count');
      await account.signOut();
      expect(!(await account.signedIn()), 'the cookie still works');
      return undefined;
    },
  },
  {
    name: 'client library: nothing works before the vault is unlocked',
    needs: 'password',
    run: async (subject) => {
      const { hestia } = await libraryOf(subject).first();
      hestia.vault.lock();
      try {
        const locked = await errorCode(hestia.records.changes({ since: 0 }));
        expect(locked === 'locked', `reading while it is locked gives "${locked}"`);
        const wrong = await errorCode(hestia.vault.unlock({ passphrase: `${passphrase}, wrong` }));
        expect(wrong === 'wrong_passphrase', `a wrong passphrase gives "${wrong}"`);
      } finally {
        await hestia.vault.unlock({ passphrase });
      }
      await hestia.records.changes({ since: 0, bodies: false });
      return undefined;
    },
  },
  {
    name: 'client library: what it sends holds neither names nor content',
    needs: 'password',
    run: async (subject) => {
      const device = await libraryOf(subject).first();
      const planted = 'planted-by-the-probe';
      device.recording = true;
      let id: string;
      try {
        await save(device, planted, { text: planted });
        expect(((await load(device, planted)) as { text: string }).text === planted, 'it is lost');
        ({ id } = await device.hestia.blobs.upload(planted, new Blob([planted.repeat(1000)])));
        await device.hestia.blobs.delete(id);
      } finally {
        device.recording = false;
      }
      expect(device.sent.length > 6, 'nothing was seen on its way');
      for (const bytes of device.sent.splice(0)) {
        const text = bytes.toString('latin1');
        // Bodies travel in base64url inside JSON: looked at as they are, and decoded.
        const decoded = [...text.matchAll(/"([\w-]{16,})"/g)].map(([, value = '']) =>
          Buffer.from(value, 'base64url').toString('latin1'),
        );
        for (const known of [planted, `"${collection}"`, passphrase]) {
          expect(![text, ...decoded].some((seen) => seen.includes(known)), `it sent ${known}`);
        }
      }
      return undefined;
    },
  },
  {
    name: 'client library: a file comes back whole and in part',
    needs: 'password',
    run: async (subject) => {
      const { blobs } = (await libraryOf(subject).first()).hestia;
      const bytes = randomBytes(5 * 1024 * 1024 + 3);
      const { id } = await blobs.upload('file', new Blob([bytes]));
      try {
        const whole = await (await blobs.download(id))?.bytes();
        expect(whole && bytes.equals(whole), 'it comes back different');
        // Across the border between two encrypted pieces.
        const [start, end] = [4 * 1024 * 1024 - 9, 4 * 1024 * 1024 + 9];
        const part = await (await blobs.download(id, { start, end }))?.bytes();
        expect(part && bytes.subarray(start, end).equals(part), 'a part of it is wrong');
      } finally {
        await blobs.delete(id);
      }
      return undefined;
    },
  },
  {
    name: 'client library: a second device joins, hears, reads, and can be signed out',
    needs: 'password',
    run: async (subject) => {
      const library = libraryOf(subject);
      const first = await library.first();
      const second = await library.device();
      const early = await errorCode(second.hestia.vault.create(passphrase));
      expect(early === 'vault_exists', `a second vault beside the first gives "${early}"`);

      const { code, used } = await first.hestia.vault.createDeviceCode({ passphrase });
      await second.hestia.vault.join(code, passphrase);
      expect(await used(), 'the code does not count as used');
      const third = await library.device();
      const again = await errorCode(third.hestia.vault.join(code, passphrase));
      expect(again === 'bad_code', `using the code twice gives "${again}"`);

      let calls = 0;
      let heard = () => {};
      const stop = second.hestia.onChange(() => {
        calls++;
        heard();
      });
      /** The next call after this moment. */
      const nextCall = () =>
        new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('it did not hear of a change')), 5000);
          heard = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      const text = content(300);
      try {
        // The first call comes with the line itself.
        if (calls === 0) await nextCall();
        const called = nextCall();
        await save(first, 'shared', { text });
        await called;
      } finally {
        stop();
      }
      const seen = (await load(second, 'shared')) as { text: string };
      expect(seen.text === text, 'the second device reads something else');

      await first.hestia.vault.removeOtherDevices({ passphrase });
      // It ends the recovery key as well, and the next run needs one.
      await library.keepRecoveryKey(first);
      const out = await errorCode(load(second, 'shared'));
      expect(out === 'signed_out', `the other device gets "${out}"`);
      const still = (await load(first, 'shared')) as { text: string };
      expect(still.text === text, 'the first device has lost the record');
      // Or a lost device could let its app in again, without the password.
      expect(!(await accountOf(subject).signedIn()), 'a browser is still signed in to Hestia');
      return undefined;
    },
  },
  {
    name: 'metrics count, and name nobody',
    needs: 'metrics',
    run: async ({ connection, shelf, credentials, metricsUrl = '' }) => {
      const before = await readMetrics(metricsUrl);
      await connection.fetch('/healthz');
      const after = await readMetrics(metricsUrl);
      const count = (metrics: typeof before) => metrics.routes.get('GET /healthz 200')?.count ?? 0;
      expect(count(after) > count(before), 'a request was not counted');
      for (const known of ['hestia.probe', origin, shelf.collection, shelf.id(0)]) {
        expect(!after.text.includes(known), 'they name an app or its data');
      }
      const label = `"${credentials?.username ?? ''}"`;
      expect(label === '""' || !after.text.includes(label), 'they name the person');
      return undefined;
    },
  },
];

/** How many records the checks use. */
export const shelfSize = 10;
